Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
exe = root & "\release\win-unpacked\DocuEdit.exe"
args = ""
For i = 0 To WScript.Arguments.Count - 1
  args = args & " """ & Replace(WScript.Arguments(i), """", """""") & """"
Next
If fso.FileExists(exe) Then
  sh.Run """" & exe & """" & args, 1, False
Else
  sh.CurrentDirectory = root
  sh.Run "cmd /c npm start", 0, False
End If
