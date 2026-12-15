// Loads out\PhoneDeckCamera.dll directly (nothing needs registering) and walks the camera the way Frame Server would, to find faults without Windows' services.
// With the agent serving a picture on the camera pipe, the centre of each sample shows whether the phone's picture came through.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mferror.h>
#include <cstdio>
#include "ids.h"
#pragma comment(lib, "mfplat.lib")
#pragma comment(lib, "mfuuid.lib")
#pragma comment(lib, "ole32.lib")
#define CHECK(x) do { HRESULT h_ = (x); printf("%-44s 0x%08lx\n", #x, (unsigned long)h_); if (FAILED(h_)) return 1; } while (0)
int wmain(int argc, wchar_t** argv) {
    CHECK(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    CHECK(MFStartup(MF_VERSION));
    CLSID clsid; CHECK(CLSIDFromString(PD_CAMERA_CLSID_STR, &clsid));
    HMODULE dll = LoadLibraryW(L"out\\PhoneDeckCamera.dll"); if (!dll) { printf("cannot load out\\PhoneDeckCamera.dll\n"); return 1; }
    typedef HRESULT(STDAPICALLTYPE* GetClass)(REFCLSID, REFIID, void**);
    GetClass get = (GetClass)GetProcAddress(dll, "DllGetClassObject");
    IClassFactory* factory = nullptr; CHECK(get(clsid, IID_PPV_ARGS(&factory)));
    IMFActivate* act = nullptr; CHECK(factory->CreateInstance(nullptr, IID_PPV_ARGS(&act)));
    IMFMediaSource* src = nullptr; CHECK(act->ActivateObject(IID_PPV_ARGS(&src)));
    IMFPresentationDescriptor* pd = nullptr; CHECK(src->CreatePresentationDescriptor(&pd));
    PROPVARIANT none; PropVariantInit(&none);
    CHECK(src->Start(pd, &GUID_NULL, &none));
    IMFMediaEvent* ev = nullptr; IMFMediaStream* stream = nullptr;
    for (int i = 0; i < 6 && !stream; i++) {
        CHECK(src->GetEvent(0, &ev)); MediaEventType t; ev->GetType(&t); printf("source event %lu\n", (unsigned long)t);
        if (t == MENewStream) { PROPVARIANT v; PropVariantInit(&v); ev->GetValue(&v); v.punkVal->QueryInterface(IID_PPV_ARGS(&stream)); PropVariantClear(&v); }
        ev->Release();
    }
    if (!stream) { printf("no stream\n"); return 1; }
    int shown = 0;
    for (int i = 0; i < 90; i++) {
        if (stream->RequestSample(nullptr) != S_OK) { printf("RequestSample failed\n"); return 1; }
        MediaEventType t; CHECK(stream->GetEvent(0, &ev)); ev->GetType(&t);
        if (t == MEMediaSample) { PROPVARIANT v; PropVariantInit(&v); ev->GetValue(&v); IMFSample* s; v.punkVal->QueryInterface(IID_PPV_ARGS(&s)); LONGLONG at = 0; DWORD len = 0; s->GetSampleTime(&at); s->GetTotalLength(&len); if (i % 15 == 0 || i == 89) { IMFMediaBuffer* mb = nullptr; BYTE* d = nullptr; if (SUCCEEDED(s->ConvertToContiguousBuffer(&mb)) && SUCCEEDED(mb->Lock(&d, nullptr, nullptr))) { if (argc > 1 && i == 89) { FILE* f = nullptr; _wfopen_s(&f, argv[1], L"wb"); if (f) { fprintf(f, "P5\n%d %d\n255\n", PD_W, PD_H); fwrite(d, 1, (size_t)PD_W * PD_H, f); fclose(f); } } printf("sample %d: %lu bytes, luma at the centre %d, at the left edge %d\n", i, (unsigned long)len, d[360 * PD_W + 640], d[360 * PD_W + 4]); mb->Unlock(); } if (mb) mb->Release(); shown++; } (void)at; s->Release(); PropVariantClear(&v); }
        else printf("stream event %lu\n", (unsigned long)t);
        ev->Release();
    }
    CHECK(src->Stop()); CHECK(src->Shutdown());
    printf("ok\n");
    return 0;
}
