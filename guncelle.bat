@echo off
rem Eklentiyi GitHub'daki son surume gunceller. Depo "git clone" ile indirilmis olmali.
rem Windows once bu klasordeki "git" adli dosyayi calistirmasin
set NoDefaultCurrentDirectoryInExePath=1
cd /d "%~dp0"
git pull --ff-only
if errorlevel 1 (
  echo.
  echo Guncellenemedi. Yukaridaki mesaja bakin.
) else (
  echo.
  echo Tamam. Simdi chrome://extensions sayfasinda eklentinin yenile simgesine basin,
  echo sonra YouTube sekmesini yenileyin.
)
pause
