// 功能说明：提供 Windows 发行包根目录启动器，负责定位并打开 scripts/start_local.vbs。

#include <windows.h>
#include <shellapi.h>

#include <filesystem>
#include <string>

namespace {

std::filesystem::path get_executable_dir() {
    std::wstring buffer(MAX_PATH, L'\0');
    DWORD length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
    while (length == buffer.size()) {
        buffer.resize(buffer.size() * 2, L'\0');
        length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
    }
    if (length == 0) {
        return std::filesystem::current_path();
    }
    buffer.resize(length);
    return std::filesystem::path(buffer).parent_path();
}

int show_error(const std::wstring& message) {
    MessageBoxW(nullptr, message.c_str(), L"MoonToolBox", MB_OK | MB_ICONERROR);
    return 1;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    const std::filesystem::path root_dir = get_executable_dir();
    const std::filesystem::path launcher_script = root_dir / L"scripts" / L"start_local.vbs";
    if (!std::filesystem::exists(launcher_script)) {
        return show_error(L"未找到启动脚本: " + launcher_script.wstring());
    }

    HINSTANCE result = ShellExecuteW(
        nullptr,
        L"open",
        launcher_script.c_str(),
        nullptr,
        root_dir.c_str(),
        SW_SHOWNORMAL
    );
    if (reinterpret_cast<INT_PTR>(result) <= 32) {
        return show_error(L"启动失败，请尝试运行 scripts\\start_local.cmd。");
    }
    return 0;
}
