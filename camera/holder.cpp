// Phone Deck Camera holder: creates the virtual camera for this Windows session and keeps it there until its input ends.
// Run it from a terminal for testing (Enter or Ctrl+C removes the camera), or let Phone Deck start it with a pipe as its input.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfvirtualcamera.h>
#include <cstdio>
#include <cwchar>
#include "ids.h"
#pragma comment(lib, "mfplat.lib")
#pragma comment(lib, "mfsensorgroup.lib")
#pragma comment(lib, "ole32.lib")

int wmain(int argc, wchar_t** argv) {
    // a class id on the command line is for testing only (it shows what Windows says about a class that is not there)
    const wchar_t* clsid = argc > 1 ? argv[1] : PD_CAMERA_CLSID_STR;
    // "system" as the second argument asks for a camera for every user that outlasts this program (administrator only); testing only
    const bool wide = argc > 2 && wcscmp(argv[2], L"system") == 0;
    HRESULT hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (SUCCEEDED(hr)) hr = MFStartup(MF_VERSION);
    if (FAILED(hr)) { fprintf(stderr, "MFStartup failed 0x%08lx\n", (unsigned long)hr); return 2; }
    IMFVirtualCamera* cam = nullptr;
    // Session lifetime, this user only: no administrator needed for this part, and the camera goes when this program does
    hr = MFCreateVirtualCamera(MFVirtualCameraType_SoftwareCameraSource, wide ? MFVirtualCameraLifetime_System : MFVirtualCameraLifetime_Session, wide ? MFVirtualCameraAccess_AllUsers : MFVirtualCameraAccess_CurrentUser,
                               PD_CAMERA_NAME, clsid, nullptr, 0, &cam);
    if (FAILED(hr)) { fprintf(stderr, "MFCreateVirtualCamera failed 0x%08lx\n", (unsigned long)hr); return 3; }
    hr = cam->Start(nullptr);
    if (FAILED(hr)) { fprintf(stderr, "Start failed 0x%08lx\n", (unsigned long)hr); cam->Release(); return 4; }
    printf("running\n"); fflush(stdout);
    // stays until its input is closed or gets a line
    char c; DWORD n = 0;
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    ReadFile(in, &c, 1, &n, nullptr);
    cam->Remove();
    cam->Shutdown();
    cam->Release();
    MFShutdown();
    return 0;
}
