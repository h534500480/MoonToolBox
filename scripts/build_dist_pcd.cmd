@rem 功能说明：构建只启用 PCD 转 PGM 和 PCD 切片的临时便携发行包。
@echo off
cd /d %~dp0\..
powershell -ExecutionPolicy Bypass -File scripts\build_dist.ps1 -Profile pcd %*
