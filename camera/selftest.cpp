// Loads the registered camera class inside this process and walks it the way Frame Server would, to find faults without Windows' services.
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
int wmain() {
    CHECK(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    CHECK(MFStartup(MF_VERSION));
    CLSID clsid; CHECK(CLSIDFromString(PD_CAMERA_CLSID_STR, &clsid));
    IMFActivate* act = nullptr; CHECK(CoCreateInstance(clsid, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&act)));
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
    for (int i = 0; i < 6; i++) {
        CHECK(stream->RequestSample(nullptr));
        CHECK(stream->GetEvent(0, &ev)); MediaEventType t; ev->GetType(&t);
        if (t == MEMediaSample) { PROPVARIANT v; PropVariantInit(&v); ev->GetValue(&v); IMFSample* s; v.punkVal->QueryInterface(IID_PPV_ARGS(&s)); LONGLONG at = 0; DWORD len = 0; s->GetSampleTime(&at); s->GetTotalLength(&len); printf("sample at %lld, %lu bytes\n", at, (unsigned long)len); s->Release(); PropVariantClear(&v); }
        else printf("stream event %lu\n", (unsigned long)t);
        ev->Release();
    }
    CHECK(src->Stop()); CHECK(src->Shutdown());
    printf("ok\n");
    return 0;
}
