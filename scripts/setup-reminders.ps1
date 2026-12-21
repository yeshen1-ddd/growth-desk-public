# 成长台「定时提醒」一键配置密钥（在你自己的电脑上运行；密钥只在这台电脑和 Vercel 之间传，不经过任何人）
# 用法：在 PowerShell 里
#   $env:VERCEL_TOKEN="你的 Vercel 令牌"
#   cd <growth-desk>
#   powershell -ExecutionPolicy Bypass -File .\scripts\setup-reminders.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if (-not $env:VERCEL_TOKEN) { Write-Host '请先运行：$env:VERCEL_TOKEN="你的 Vercel 令牌"' -ForegroundColor Yellow; exit 1 }
if (-not (Test-Path '.vercel\project.json')) { Write-Host '这个目录还没关联 Vercel 项目：先运行一次 vercel link 选 growth-desk' -ForegroundColor Yellow; exit 1 }

function New-Secret { node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))" }

function Set-VercelEnv([string]$Name, [string]$Value) {
  $tmp = [IO.Path]::GetTempFileName()
  try {
    [IO.File]::WriteAllText($tmp, $Value)            # 不带换行写入临时文件
    cmd /c "vercel env rm $Name production --yes --token %VERCEL_TOKEN% >NUL 2>&1"  # 重跑时先删旧值，没有就忽略
    cmd /c "vercel env add $Name production --token %VERCEL_TOKEN% < `"$tmp`" >NUL"
    if ($LASTEXITCODE -ne 0) { throw "写入 $Name 失败（退出码 $LASTEXITCODE）" }
    Write-Host "  已写入 $Name" -ForegroundColor Green
  } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}

Write-Host '1/4 生成服务器访问口令和它的哈希'
$token = New-Secret
$hash  = node -e "process.stdout.write(require('node:crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" $token
Set-VercelEnv 'ACCESS_HASH' $hash

Write-Host '2/4 生成 QStash 回调口令'
Set-VercelEnv 'TICK_SECRET' (New-Secret)

Write-Host '3/4 生成推送签名密钥（VAPID，P-256）'
$vapid = node -e "const c=require('node:crypto');const e=c.createECDH('prime256v1');e.generateKeys();process.stdout.write(JSON.stringify({pub:e.getPublicKey().toString('base64url'),priv:(()=>{const p=e.getPrivateKey();const k=Buffer.alloc(32);p.copy(k,32-p.length);return k.toString('base64url')})()}))" | ConvertFrom-Json
Set-VercelEnv 'VAPID_PUBLIC_KEY'  $vapid.pub
Set-VercelEnv 'VAPID_PRIVATE_KEY' $vapid.priv

Write-Host '4/4 重新部署让环境变量生效'
$answer = Read-Host '现在运行 vercel --prod 吗？(y/n)'
if ($answer -eq 'y') { vercel --prod --token $env:VERCEL_TOKEN }

Set-Clipboard -Value $token
Write-Host ''
Write-Host '完成。服务器访问口令已复制到剪贴板：' -ForegroundColor Cyan
Write-Host "  $token"
Write-Host '请马上存进密码管理器（能同步到手机最方便），然后在 iPhone 主屏的成长台：设置 → 我的服务器 → 粘贴口令并保存，再打开提醒。' -ForegroundColor Cyan
Write-Host '关掉这个窗口后口令就不再显示；忘了的话重新运行本脚本即可（旧口令随之失效）。' -ForegroundColor DarkGray
