Option Explicit

Dim shell, fso, root, pythonw, desktopScript, command, index
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

root = fso.GetParentFolderName(WScript.ScriptFullName)
pythonw = root & "\backend\.venv\Scripts\pythonw.exe"
desktopScript = root & "\desktop.py"

If Not fso.FileExists(pythonw) Then
    MsgBox "Twilight DJ backend is not installed." & vbCrLf & vbCrLf & _
           "Run backend\setup_backend.ps1 first.", 16, "Twilight DJ"
    WScript.Quit 1
End If

If Not fso.FileExists(desktopScript) Then
    MsgBox "desktop.py was not found next to this launcher.", 16, "Twilight DJ"
    WScript.Quit 1
End If

command = """" & pythonw & """ """ & desktopScript & """"

' Forward optional desktop.py arguments, e.g. --projector for two-screen launch.
For index = 0 To WScript.Arguments.Count - 1
    command = command & " """ & WScript.Arguments(index) & """"
Next

shell.CurrentDirectory = root
shell.Run command, 0, False
