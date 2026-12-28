# Copyright 2026 Helium fork contributors.
# Distributed under the terms of the GPL-3.0 license.
# Only inspect the disposable browser started by windows_screenshot.mjs.
param([int]$BrowserId, [ValidateSet('ask','summary')][string]$Action)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$scope = [System.Windows.Automation.TreeScope]
$processCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $BrowserId)
$menuCondition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::MenuItem)

function Find-MenuItem([string]$Name) {
    for ($attempt = 0; $attempt -lt 20; ++$attempt) {
        $seen = @()
        foreach ($window in $root.FindAll($scope::Children, $processCondition)) {
            try {
                foreach ($item in $window.FindAll($scope::Subtree, $menuCondition)) {
                    $label = $item.Current.Name
                    $seen += $label
                    if ($label -eq $Name -and $item.Current.IsEnabled -and !$item.Current.IsOffscreen) {
                        return $item
                    }
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] {
                # A Views popup can be recreated as its submenu opens.
            }
        }
        Start-Sleep -Milliseconds 150
    }
    throw "Missing enabled menu item '$Name'. Browser menu items were $($seen -join ', ')"
}

$parent = Find-MenuItem 'Assistant'
$expand = [System.Windows.Automation.ExpandCollapsePattern]::Pattern
$invoke = [System.Windows.Automation.InvokePattern]::Pattern
$pattern = $null
if ($parent.TryGetCurrentPattern($expand, [ref]$pattern)) {
    $pattern.Expand()
} elseif ($parent.TryGetCurrentPattern($invoke, [ref]$pattern)) {
    $pattern.Invoke()
} else {
    throw "Assistant submenu has no expand or invoke action"
}
$name = if ($Action -eq 'ask') { 'Ask about selection' } else { 'Summarize this page' }
$command = Find-MenuItem $name
Write-Output "Invoking Assistant > $name"
if ($command.TryGetCurrentPattern($invoke, [ref]$pattern)) {
    $pattern.Invoke()
} else {
    throw "Menu item has no invoke action"
}
