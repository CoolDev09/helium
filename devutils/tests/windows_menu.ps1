# Copyright 2026 Helium fork contributors.
# Distributed under the terms of the GPL-3.0 license.
# Only inspect the disposable browser started by windows_screenshot.mjs.
param([int]$BrowserId, [ValidateSet('ask','summary')][string]$Action)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class TestWindows {
    delegate bool Visitor(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor visit,IntPtr param);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window,out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,int msg,int wp,int lp);
    public static IntPtr[] Visible(int process) {
        var handles = new List<IntPtr>();
        EnumWindows(delegate(IntPtr window, IntPtr _){
            int pid;
            GetWindowThreadProcessId(window,out pid);
            if (pid==process && IsWindowVisible(window)) handles.Add(window);
            return true;
        },IntPtr.Zero);
        return handles.ToArray();
    }
    public static void Key(IntPtr window, int code) {
        PostMessage(window,256,code,1);
        PostMessage(window,257,code,unchecked((int)0xC0000001));
    }
}
'@
$scope = [System.Windows.Automation.TreeScope]
$all = [System.Windows.Automation.Condition]::TrueCondition

function Find-MenuItem([string]$Name) {
    for ($attempt = 0; $attempt -lt 10; ++$attempt) {
        $seen = @()
        $handles = [TestWindows]::Visible($BrowserId)
        if ($attempt -eq 0) { Write-Host "Visible browser windows $handles" }
        foreach ($handle in $handles) {
            try {
                $window = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
                $items = $window.FindAll($scope::Subtree, $all)
                if ($attempt -eq 0) {
                    $labels = $items | Select-Object -First 65 | ForEach-Object { $_.Current.Name }
                    Write-Host "Window $handle $($window.Current.ClassName) $($window.Current.BoundingRectangle) elements $($items.Count) $($labels -join ', ')"
                }
                foreach ($item in $items) {
                    $label = $item.Current.Name
                    if ($label -eq $Name) {
                        Write-Host "Found $label $($item.Current.ControlType.ProgrammaticName) enabled $($item.Current.IsEnabled) offscreen $($item.Current.IsOffscreen)"
                        if ($item.Current.IsEnabled -and $item.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem) { return $item }
                    }
                    if ($label) { $seen += $label }
                }
            } catch [System.Windows.Automation.ElementNotAvailableException] {
                # A Views popup can be recreated as its submenu opens.
            }
        }
        if ($attempt -eq 3 -and $Name -eq 'Assistant' -and $handles.Length -eq 1) {
            Write-Host 'Opening context menu via Apps key'
            [TestWindows]::Key($handles[0], 93)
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
