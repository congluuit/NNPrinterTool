$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing

try {
    $doc = [System.Drawing.Printing.PrintDocument]::new()
    $doc.PrinterSettings.PrinterName = $env:NNPRINT_QUEUE
    if (!$doc.PrinterSettings.IsValid) { throw 'The selected printer is unavailable.' }
    $settings = $doc.PrinterSettings
    $paperSizes = @($settings.PaperSizes)
    $paperSources = @($settings.PaperSources)
    $resolutions = @($settings.PrinterResolutions)

    if (!$env:NNPRINT_STAGING) {
        $default = $doc.DefaultPageSettings.PaperSize
        $papers = @(
            for ($i = 0; $i -lt $paperSizes.Count; $i++) {
                $paper = $paperSizes[$i]
                if ($paper.Width -le 0 -or $paper.Height -le 0) { continue }
                $margins = $null
                try {
                    $page = $doc.DefaultPageSettings
                    $page.Landscape = $false
                    $page.PaperSize = $paper
                    $area = $page.PrintableArea
                    if ($area.Width -gt 0 -and $area.Height -gt 0) {
                        $margins = @($area.Top, ($paper.Width - $area.Right), ($paper.Height - $area.Bottom), $area.Left) |
                            ForEach-Object { [Math]::Max(0, $_ * 0.254) }
                    }
                } catch {}
                @{
                    id = [string]$i
                    label = $paper.PaperName
                    widthMm = $paper.Width * 0.254
                    heightMm = $paper.Height * 0.254
                    marginsMm = $margins
                }
            }
        )
        $defaultPaper = $null
        for ($i = 0; $i -lt $paperSizes.Count; $i++) {
            $paper = $paperSizes[$i]
            if ($paper.RawKind -eq $default.RawKind -and $paper.Width -eq $default.Width -and $paper.Height -eq $default.Height) {
                $defaultPaper = [string]$i
                break
            }
        }
        $duplex = @()
        if ($settings.CanDuplex) { $duplex = @('longEdge', 'shortEdge') }
        $trays = @(
            for ($i = 0; $i -lt $paperSources.Count; $i++) {
                @{ id = [string]$i; label = $paperSources[$i].SourceName }
            }
        )
        $qualities = @(
            for ($i = 0; $i -lt $resolutions.Count; $i++) {
                $resolution = $resolutions[$i]
                if ($resolution.X -gt 0 -and $resolution.Y -gt 0) {
                    @{ id = [string]$i; label = "$($resolution.X) × $($resolution.Y) dpi" }
                }
            }
        )
        @{
            color = $settings.SupportsColor
            duplex = $duplex
            papers = $papers
            defaultPaper = $defaultPaper
            trays = $trays
            qualities = $qualities
            maxCopies = [Math]::Max(1, [Math]::Min(999, $settings.MaximumCopies))
        } | ConvertTo-Json -Compress -Depth 5
    } else {
        $jobDir = $env:NNPRINT_STAGING
        $job = Get-Content -LiteralPath (Join-Path $jobDir 'job.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($job.mediaType) { throw 'Paper type is not available through this driver.' }
        if ($job.copies -gt [Math]::Max(1, $settings.MaximumCopies)) { throw 'The printer cannot make that many copies.' }
        if ($job.sides -in @('longEdge', 'shortEdge') -and !$settings.CanDuplex) { throw 'Two-sided printing is unavailable.' }
        if ($job.color -eq 'color' -and !$settings.SupportsColor) { throw 'Color printing is unavailable.' }
        $doc.DocumentName = $job.title
        $doc.PrintController = [System.Drawing.Printing.StandardPrintController]::new()
        $settings.Copies = [int16]$job.copies
        $settings.Collate = [bool]$job.collate
        switch ($job.sides) {
            'simplex' { if ($settings.CanDuplex) { $settings.Duplex = 'Simplex' } }
            'longEdge' { $settings.Duplex = 'Vertical' }
            'shortEdge' { $settings.Duplex = 'Horizontal' }
        }
        $page = $doc.DefaultPageSettings
        $page.Landscape = [bool]$job.landscape
        if ($job.color -ne 'default' -and $settings.SupportsColor) { $page.Color = $job.color -eq 'color' }
        if ($job.paper) {
            if ($job.paper -notmatch '^\d+$' -or [int]$job.paper -ge $paperSizes.Count) { throw 'The selected paper size is unavailable.' }
            $page.PaperSize = $paperSizes[[int]$job.paper]
        }
        if ($job.tray) {
            if ($job.tray -notmatch '^\d+$' -or [int]$job.tray -ge $paperSources.Count) { throw 'The selected paper tray is unavailable.' }
            $page.PaperSource = $paperSources[[int]$job.tray]
        }
        if ($job.quality) {
            if ($job.quality -notmatch '^\d+$' -or [int]$job.quality -ge $resolutions.Count) { throw 'The selected resolution is unavailable.' }
            $page.PrinterResolution = $resolutions[[int]$job.quality]
        }
        $script:pageIndex = 0
        $doc.add_PrintPage({
            param($sender, $event)
            $image = [System.Drawing.Image]::FromFile((Join-Path $jobDir "$script:pageIndex.jpg"))
            try {
                $event.Graphics.DrawImage($image, [System.Drawing.RectangleF]::new(
                    -$event.PageSettings.HardMarginX, -$event.PageSettings.HardMarginY,
                    $event.PageBounds.Width, $event.PageBounds.Height))
            } finally {
                $image.Dispose()
            }
            $script:pageIndex++
            $event.HasMorePages = $script:pageIndex -lt $job.payloads.Count
        })
        $doc.Print()
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($doc) { $doc.Dispose() }
}
