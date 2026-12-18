param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('apk', 'installer')]
    [string]$Artifact
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtimeInstaller = Join-Path $PSScriptRoot 'install-runtime.ps1'

function Write-Step {
    param([string]$Message)
    [Console]::Out.WriteLine("[$(Get-Date -Format 'HH:mm:ss')] $Message")
}

function Test-NodeVersion {
    param([string]$Version)
    if ($Version -notmatch '^v?(\d+)\.(\d+)') { return $false }
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    return ($major -eq 22 -and $minor -ge 13) -or
        ($major -eq 24 -and $minor -ge 3) -or
        ($major -ge 26)
}

function Ensure-Node {
    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    $version = if ($node) { (& $node.Source --version 2>&1 | Select-Object -First 1).ToString().Trim() } else { '' }
    if (-not (Test-NodeVersion $version)) {
        Write-Step 'A supported Node.js version is required. Installing it with the runtime installer...'
        $resultFile = Join-Path $env:TEMP ("heigen-node-path-{0}.txt" -f [guid]::NewGuid().ToString('N'))
        try {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $runtimeInstaller `
                -Runtime node -ResultFile $resultFile
            if ($LASTEXITCODE -ne 0) {
                throw "Node.js installation failed with exit code $LASTEXITCODE."
            }
            if (Test-Path -LiteralPath $resultFile) {
                $nodeFolder = (Get-Content -LiteralPath $resultFile -Raw).Trim()
                if ($nodeFolder) { $env:Path = "$nodeFolder;$nodeFolder\Scripts;$env:Path" }
            }
        } finally {
            Remove-Item -LiteralPath $resultFile -Force -ErrorAction SilentlyContinue
        }
        $node = Get-Command node.exe -ErrorAction SilentlyContinue
        $version = if ($node) { (& $node.Source --version 2>&1 | Select-Object -First 1).ToString().Trim() } else { '' }
        if (-not (Test-NodeVersion $version)) {
            throw 'Node.js is still unavailable. Restart this launcher after installation and try again.'
        }
    }

    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) { throw 'npm.cmd was not found with the selected Node.js installation.' }
    Write-Step "Using Node.js $version."
    $script:NpmCommand = $npm.Source
}

function Get-JavaHome {
    $candidates = @()
    if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }
    foreach ($pattern in @(
        (Join-Path $env:ProgramFiles 'Eclipse Adoptium\jdk-*'),
        (Join-Path $env:ProgramFiles 'Java\jdk-*'),
        (Join-Path $env:ProgramFiles 'Microsoft\jdk-*'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Eclipse Adoptium\jdk-*')
    )) {
        $candidates += Get-ChildItem -Path $pattern -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object { $_.FullName }
    }

    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        $javaExe = Join-Path $candidate 'bin\java.exe'
        if (-not (Test-Path -LiteralPath $javaExe)) { continue }
        $previousErrorActionPreference = $ErrorActionPreference
        try {
            $ErrorActionPreference = 'Continue'
            $versionText = (& $javaExe -version 2>&1 | Out-String)
        } finally {
            $ErrorActionPreference = $previousErrorActionPreference
        }
        if ($versionText -match 'version "(\d+)') {
            if ([int]$Matches[1] -ge 17) { return $candidate }
        }
    }
    return $null
}

function Ensure-Java {
    $javaHome = Get-JavaHome
    if (-not $javaHome) {
        Write-Step 'A JDK 17 or newer is required. Installing Eclipse Temurin 17 with winget...'
        $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
        if (-not $winget) {
            throw 'JDK 17+ is missing and winget is unavailable. Install a JDK from https://adoptium.net/temurin/releases/?version=17, then retry.'
        }
        & $winget.Source install --id EclipseAdoptium.Temurin.17.JDK --exact --silent `
            --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) {
            throw "JDK installation failed with exit code $LASTEXITCODE. Install JDK 17+ from https://adoptium.net/temurin/releases/?version=17 and retry."
        }
        $javaHome = Get-JavaHome
        if (-not $javaHome) {
            throw 'JDK installation completed, but a JDK 17+ could not be found. Restart Windows or set JAVA_HOME, then retry.'
        }
    }
    $env:JAVA_HOME = $javaHome
    $env:Path = "$(Join-Path $javaHome 'bin');$env:Path"
    Write-Step "Using JDK at $javaHome."
}

function Get-AndroidSdkRoot {
    foreach ($candidate in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT)) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
    }

    $localProperties = Join-Path $root 'HeigenKiosk-apk\android\local.properties'
    if (Test-Path -LiteralPath $localProperties) {
        $sdkLine = Get-Content -LiteralPath $localProperties |
            Where-Object { $_ -match '^\s*sdk\.dir\s*=' } |
            Select-Object -First 1
        if ($sdkLine -and $sdkLine -match '^\s*sdk\.dir\s*=\s*(.+?)\s*$') {
            $candidate = $Matches[1] -replace '\\\\', '\'
            if (Test-Path -LiteralPath $candidate) { return $candidate }
        }
    }

    return Join-Path $env:LOCALAPPDATA 'Android\Sdk'
}

function Install-AndroidCommandLineTools {
    param([string]$SdkRoot)

    $toolsParent = Join-Path $SdkRoot 'cmdline-tools'
    $toolsVersion = '19.0'
    $versionedTools = Join-Path $toolsParent $toolsVersion
    $sdkManager = Join-Path $versionedTools 'bin\sdkmanager.bat'
    if (Test-Path -LiteralPath $sdkManager) { return $sdkManager }

    Write-Step "Downloading Android SDK command-line tools $toolsVersion from the official Android SDK repository..."
    [Net.ServicePointManager]::SecurityProtocol =
        [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    [xml]$repository = (Invoke-WebRequest `
        -Uri 'https://dl.google.com/android/repository/repository2-1.xml' `
        -UseBasicParsing).Content
    $package = $repository.SelectSingleNode(
        "//*[local-name()='remotePackage'][@path='cmdline-tools;$toolsVersion']"
    )
    if (-not $package) {
        throw "Could not find Android SDK command-line tools $toolsVersion in the official repository."
    }

    # Newer tools replace sdkmanager with an Android CLI that does not accept SDK package IDs.
    $windowsArchive = $package.SelectNodes(".//*[local-name()='archive']") |
        Where-Object {
            $hostOs = $_.SelectSingleNode("./*[local-name()='host-os']")
            $hostOs -and $hostOs.InnerText -eq 'windows'
        } |
        Select-Object -First 1
    $archiveName = if ($windowsArchive) {
        $windowsArchive.SelectSingleNode(".//*[local-name()='url']").InnerText
    }
    if (-not $archiveName -or $archiveName -notmatch '^commandlinetools-win-\d+_latest\.zip$') {
        throw "Could not find the official Windows SDK command-line tools $toolsVersion archive."
    }
    $downloadUrl = "https://dl.google.com/android/repository/$archiveName"

    if (Test-Path -LiteralPath $versionedTools) {
        throw "An incomplete Android command-line tools folder already exists at $versionedTools. Remove that folder and retry."
    }

    New-Item -ItemType Directory -Force -Path $toolsParent | Out-Null
    $downloadZip = Join-Path $env:TEMP ("android-commandlinetools-{0}.zip" -f [guid]::NewGuid().ToString('N'))
    $extractRoot = Join-Path $env:TEMP ("android-commandlinetools-{0}" -f [guid]::NewGuid().ToString('N'))
    try {
        Invoke-WebRequest -Uri $downloadUrl -OutFile $downloadZip -UseBasicParsing
        Expand-Archive -LiteralPath $downloadZip -DestinationPath $extractRoot -Force
        $extractedTools = Join-Path $extractRoot 'cmdline-tools'
        if (-not (Test-Path -LiteralPath (Join-Path $extractedTools 'bin\sdkmanager.bat'))) {
            throw 'The downloaded Android SDK command-line tools archive has an unexpected layout.'
        }
        Move-Item -LiteralPath $extractedTools -Destination $versionedTools
    } finally {
        Remove-Item -LiteralPath $downloadZip -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $extractRoot -Recurse -Force -ErrorAction SilentlyContinue
    }

    return $sdkManager
}

function Ensure-AndroidSdk {
    $sdkRoot = Get-AndroidSdkRoot
    New-Item -ItemType Directory -Force -Path $sdkRoot | Out-Null
    $sdkManager = Install-AndroidCommandLineTools -SdkRoot $sdkRoot
    $env:ANDROID_HOME = $sdkRoot
    $env:ANDROID_SDK_ROOT = $sdkRoot
    $env:Path = "$(Join-Path $sdkRoot 'platform-tools');$env:Path"

    $previousErrorActionPreference = $ErrorActionPreference
    $previousSkipJdkCheck = $env:SKIP_JDK_VERSION_CHECK
    try {
        $ErrorActionPreference = 'Continue'
        $env:SKIP_JDK_VERSION_CHECK = 'true'
        Write-Step 'Accepting Android SDK licenses...'
        $answers = ((1..100 | ForEach-Object { 'y' }) -join [Environment]::NewLine) + [Environment]::NewLine
        $answers | & $sdkManager "--sdk_root=$sdkRoot" --licenses
        if ($LASTEXITCODE -ne 0) { throw "Android SDK license setup failed with exit code $LASTEXITCODE." }

        Write-Step 'Installing required Android SDK packages (platform 34, build tools 34.0.0, NDK 26.1.10909125)...'
        & $sdkManager "--sdk_root=$sdkRoot" 'platform-tools' 'platforms;android-34' `
            'build-tools;34.0.0' 'ndk;26.1.10909125'
        if ($LASTEXITCODE -ne 0) { throw "Android SDK package installation failed with exit code $LASTEXITCODE." }
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
        if ($null -eq $previousSkipJdkCheck) {
            Remove-Item Env:SKIP_JDK_VERSION_CHECK -ErrorAction SilentlyContinue
        } else {
            $env:SKIP_JDK_VERSION_CHECK = $previousSkipJdkCheck
        }
    }
    $requiredFiles = @(
        'platform-tools\adb.exe',
        'platforms\android-34\android.jar',
        'build-tools\34.0.0\aapt.exe',
        'ndk\26.1.10909125\source.properties'
    )
    $missingFiles = @($requiredFiles | Where-Object {
        -not (Test-Path -LiteralPath (Join-Path $sdkRoot $_))
    })
    if ($missingFiles.Count -gt 0) {
        throw "Android SDK setup did not install required package files: $($missingFiles -join ', ')."
    }
    Write-Step "Android SDK ready at $sdkRoot."
}

function Invoke-Npm {
    param(
        [string]$Npm,
        [string]$Directory,
        [string[]]$Arguments
    )
    Push-Location $Directory
    $previousErrorActionPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        & $Npm @Arguments
        if ($LASTEXITCODE -ne 0) {
            throw "Command 'npm $($Arguments -join ' ')' failed with exit code $LASTEXITCODE."
        }
    } finally {
        $ErrorActionPreference = $previousErrorActionPreference
        Pop-Location
    }
}

try {
    Ensure-Node
    $npm = $script:NpmCommand
    if (-not $npm) { throw 'Node.js setup did not provide an npm.cmd path.' }
    if ($Artifact -eq 'apk') {
        Ensure-Java
        Ensure-AndroidSdk
        Write-Step 'Building the release APK. Gradle and npm will download project dependencies as needed...'
        Invoke-Npm -Npm $npm -Directory (Join-Path $root 'HeigenKiosk-apk') `
            -Arguments @('run', 'build:release-apk')
        $outputPath = Join-Path $root 'HeigenKiosk-apk\dist\HeigenStudioKiosk-release.apk'
    } else {
        foreach ($project in @('electron-app', 'HeigenKiosk')) {
            $projectDir = Join-Path $root $project
            if (-not (Test-Path -LiteralPath (Join-Path $projectDir 'node_modules'))) {
                Write-Step "Installing npm dependencies for $project..."
                Invoke-Npm -Npm $npm -Directory $projectDir -Arguments @('ci')
            } else {
                Write-Step "Dependencies already installed for $project."
            }
        }
        Write-Step 'Building the Windows NSIS installer...'
        Invoke-Npm -Npm $npm -Directory (Join-Path $root 'electron-app') `
            -Arguments @('run', 'dist:win')
        $version = (Get-Content -LiteralPath (Join-Path $root 'electron-app\package.json') -Raw |
            ConvertFrom-Json).version
        $outputPath = Join-Path $root "electron-app\release\Heigen Studio Setup $version.exe"
    }

    if (-not (Test-Path -LiteralPath $outputPath)) {
        throw "Build finished without creating the expected artifact: $outputPath"
    }
    Write-Step "BUILD COMPLETE: $outputPath"
} catch {
    Write-Step "BUILD FAILED: $($_.Exception.Message)"
    exit 1
}
