$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]
foreach ($tag in @('ko', 'ko-KR', 'en')) {
  $lang = [Windows.Globalization.Language]::new($tag)
  $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
  Write-Output "$tag $([bool]$eng)"
}
$user = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
Write-Output "user $([bool]$user)"
if ($user) { Write-Output $user.RecognizerLanguage.LanguageTag }
