' Starts run-agent.cmd with no visible window. Used by the Startup shortcut.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run """" & here & "\run-agent.cmd" & """", 0, False
