param(
    [Parameter(Mandatory = $true)][string]$AppId,
    [string]$PipeName = '',
    [switch]$Once
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Read-ToastData([string]$Value) {
    $result = @{}
    foreach ($part in $Value.Split(';')) {
        $separator = $part.IndexOf('=')
        if ($separator -gt 0) { $result[$part.Substring(0, $separator)] = $part.Substring($separator + 1) }
    }
    return $result
}

function Get-TrackedNotifications($Toasts, [string]$ExpectedPipe) {
    # SnoreToast uses -id as Tag, "SnoreToast" as Group and embeds its callback
    # pipe in the launch/button data. Never report another connection's toasts.
    foreach ($toast in $Toasts) {
        if ($toast.Group -cne 'SnoreToast') { continue }
        $data = Read-ToastData ($toast.Content.DocumentElement.GetAttribute('launch'))
        if (-not $ExpectedPipe -or $data['pipe'] -cne $ExpectedPipe -or $data['notificationId'] -cne $toast.Tag) { continue }
        $buttons = @(foreach ($action in $toast.Content.GetElementsByTagName('action')) {
            $actionData = Read-ToastData ($action.GetAttribute('arguments'))
            if ($actionData['pipe'] -ceq $ExpectedPipe -and $actionData['notificationId'] -ceq $toast.Tag -and $actionData['action'] -ceq 'buttonClicked') {
                [string]$action.GetAttribute('content')
            }
        })
        [pscustomobject]@{ id = [string]$toast.Tag; buttons = $buttons }
    }
}

# Read-only: never change the user's notification settings.
$managerType = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$apiType = [Windows.Foundation.Metadata.ApiInformation, Windows.Foundation, ContentType = WindowsRuntime]
$hasMode = $apiType::IsPropertyPresent('Windows.UI.Notifications.ToastNotificationManagerForUser', 'NotificationMode')
$manager = $managerType::GetDefault()
$notifier = $managerType::CreateToastNotifier($AppId)

if (-not $Once) {
    # EOF on the parent's pipe ends the helper even if the parent is terminated.
    $inputStream = [Console]::OpenStandardInput()
    $inputBuffer = New-Object byte[] 1
    $inputRead = $inputStream.BeginRead($inputBuffer, 0, 1, $null, $null)
}
try {
    do {
        $mode = $null
        $setting = $null
        $failure = $null
        $notifications = $null
        $historyError = $null
        try {
            if ($hasMode) { $mode = [int]$manager.NotificationMode }
            $setting = [int]$notifier.Setting
        } catch { $failure = $_.Exception.Message }
        try {
            $notifications = @(Get-TrackedNotifications ($managerType::History.GetHistory($AppId)) $PipeName)
        } catch { $notifications = $null; $historyError = $_.Exception.Message }
        [pscustomobject]@{ mode = $mode; setting = $setting; error = $failure; notifications = $notifications; historyError = $historyError } | ConvertTo-Json -Compress -Depth 4
        [Console]::Out.Flush()
        if ($Once) { break }
        # A heartbeat also lets the parent detect a stalled helper.
        [void]$inputRead.AsyncWaitHandle.WaitOne(1000)
    } while (-not $inputRead.IsCompleted)
} finally {
    if ($inputStream) { $inputStream.Dispose() }
}
