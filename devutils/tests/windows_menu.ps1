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
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window,ref Point pos);
    public static void Click(IntPtr window, int x, int y) {
        var pos = new Point{x=x, y=y};
        if (!ScreenToClient(window,ref pos)) throw new Exception("Missing menu");
        int lp=(pos.y<<16)|(pos.x&0xffff);
        if (!PostMessage(window,0x200,0,lp) || !PostMessage(window,0x201,1,lp) ||
            !PostMessage(window,0x202,0,lp)) throw new Exception("Could not click");
    }
}
'@
$scope = [System.Windows.Automation.TreeScope]
$all = [System.Windows.Automation.Condition]::TrueCondition

function Find-MenuItem([string]$Name) {
    for ($attempt = 0; $attempt -lt 10; ++$attempt) {
        $seen = @()
        $handles = [TestWindows]::Visible($BrowserId)
        foreach ($handle in $handles) {
            try {
                $window = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
                $items = $window.FindAll($scope::Subtree, $all)
                foreach ($item in $items) {
                    $label = $item.Current.Name
                    if ($label -eq $Name -and $item.Current.IsEnabled -and !$item.Current.IsOffscreen -and
                        $item.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem) {
                        $script:popup = $handle
                        return $item
                    }
                    if ($label) { $seen += $label }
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
# Queue mouse input on the popup. A synchronous accessibility Invoke can
# intercept the browser's exception at the COM boundary on the old build.
$bounds = $command.Current.BoundingRectangle
[TestWindows]::Click($script:popup, ($bounds.X+$bounds.Width/2), ($bounds.Y+$bounds.Height/2))
