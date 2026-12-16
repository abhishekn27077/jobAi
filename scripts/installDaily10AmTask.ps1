# Installs Windows Task Scheduler task to run CareerOS Daily Sync every day at 10:00 AM local time (IST)
$TaskName = "CareerOS_Daily_10AM_IST"
$WorkingDir = "D:\job\job"
$NodeExe = (Get-Command node).Source
$Action = New-ScheduledTaskAction -Execute $NodeExe -Argument "scripts/careerosApplySync.mjs" -WorkingDirectory $WorkingDir
$Trigger = New-ScheduledTaskTrigger -Daily -At "10:00AM"
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description "CareerOS Daily Job Discovery, Tailored Resume PDF & Gmail Draft Queue at 10:00 AM IST" -Force
Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State
