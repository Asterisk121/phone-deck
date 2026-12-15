// Reads the phone's pictures from the agent's named pipe, decodes them and keeps the newest one as NV12 for the camera to hand out.
// Runs in Frame Server's host, so every byte from the pipe is treated as untrusted: lengths are capped, sizes are checked before anything is allocated.
#pragma once
#include <windows.h>
#include <wincodec.h>
#include <cstdint>
#include <cstring>
#include <new>
#include <vector>
#include "ids.h"

#pragma comment(lib, "windowscodecs.lib")

#ifndef FEED_LOG
#define FEED_LOG(...) ((void)0)
#endif

class Feed {
public:
    Feed() { InitializeCriticalSection(&cs_); stop_ = CreateEventW(nullptr, TRUE, FALSE, nullptr); }
    ~Feed() { Stop(); if (stop_) CloseHandle(stop_); DeleteCriticalSection(&cs_); }

    void Start() {
        if (thread_ || !stop_) return;
        ResetEvent(stop_);
        thread_ = CreateThread(nullptr, 0, &Feed::Run, this, 0, nullptr);
    }
    // Ends the reader and waits for it: the camera file must not be unloaded while it still runs.
    void Stop() {
        if (!thread_) return;
        SetEvent(stop_);
        WaitForSingleObject(thread_, INFINITE);
        CloseHandle(thread_); thread_ = nullptr;
    }

    // Copies the newest picture (NV12, PD_W x PD_H) into `nv12`. False when there is none, or the newest is older than two seconds.
    bool Latest(BYTE* nv12) {
        bool ok = false;
        EnterCriticalSection(&cs_);
        if (have_ && GetTickCount64() - at_ < 2000) { memcpy(nv12, frame_.data(), frame_.size()); ok = true; }
        LeaveCriticalSection(&cs_);
        return ok;
    }

private:
    static constexpr DWORD kMaxFrame = 2000000;   // the agent never sends more
    static constexpr UINT kMaxSide = 4096;        // and no side of a picture may pass this

    static DWORD WINAPI Run(LPVOID self) { static_cast<Feed*>(self)->Loop(); return 0; }

    // Reads exactly `n` bytes, or returns false when the pipe closed, failed or the camera is stopping.
    bool ReadAll(HANDLE pipe, HANDLE ev, BYTE* to, DWORD n) {
        DWORD got = 0;
        while (got < n) {
            OVERLAPPED o = {}; o.hEvent = ev; ResetEvent(ev);
            DWORD done = 0;
            if (!ReadFile(pipe, to + got, n - got, &done, &o)) {
                if (GetLastError() != ERROR_IO_PENDING) return false;
                HANDLE both[2] = { stop_, ev };
                if (WaitForMultipleObjects(2, both, FALSE, INFINITE) == WAIT_OBJECT_0) { CancelIoEx(pipe, &o); GetOverlappedResult(pipe, &o, &done, TRUE); return false; }
                if (!GetOverlappedResult(pipe, &o, &done, FALSE)) return false;
            }
            if (done == 0) return false;
            got += done;
        }
        return true;
    }

    void Loop() {
        const bool com = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
        IWICImagingFactory* wic = nullptr;
        HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
        FEED_LOG("feed: WIC factory 0x%08lx", (unsigned long)hr);
        HANDLE ev = CreateEventW(nullptr, TRUE, FALSE, nullptr);
        std::vector<BYTE> jpeg;
        while (wic && ev && WaitForSingleObject(stop_, 0) != WAIT_OBJECT_0) {
            // read only: that is all the pipe's default security gives a service account
            HANDLE pipe = CreateFileW(PD_PIPE, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nullptr);
            if (pipe == INVALID_HANDLE_VALUE) {
                static DWORD lastErr = 0; DWORD e = GetLastError(); if (e != lastErr) { lastErr = e; FEED_LOG("feed: pipe open failed, error %lu", (unsigned long)e); }
                if (WaitForSingleObject(stop_, 500) == WAIT_OBJECT_0) break;
                continue;
            }
            FEED_LOG("feed: pipe open");
            for (;;) {
                DWORD len = 0;
                if (!ReadAll(pipe, ev, reinterpret_cast<BYTE*>(&len), 4)) break;
                if (len == 0) { EnterCriticalSection(&cs_); have_ = false; LeaveCriticalSection(&cs_); continue; }   // the phone stopped
                if (len > kMaxFrame) { FEED_LOG("feed: frame of %lu bytes refused", (unsigned long)len); break; }
                jpeg.resize(len);
                if (!ReadAll(pipe, ev, jpeg.data(), len)) break;
                Decode(wic, jpeg.data(), len);
            }
            CloseHandle(pipe);
            if (WaitForSingleObject(stop_, 300) == WAIT_OBJECT_0) break;
        }
        if (ev) CloseHandle(ev);
        if (wic) wic->Release();
        if (com) CoUninitialize();
    }

    // JPEG -> fitted inside PD_W x PD_H (black bars, never stretched) -> NV12
    void Decode(IWICImagingFactory* wic, const BYTE* data, DWORD len) {
        IWICStream* stream = nullptr; IWICBitmapDecoder* dec = nullptr; IWICBitmapFrameDecode* fr = nullptr;
        IWICBitmapScaler* scaler = nullptr; IWICFormatConverter* conv = nullptr;
        HRESULT hr = wic->CreateStream(&stream);
        if (SUCCEEDED(hr)) hr = stream->InitializeFromMemory(const_cast<BYTE*>(data), len);
        if (SUCCEEDED(hr)) hr = wic->CreateDecoderFromStream(stream, nullptr, WICDecodeMetadataCacheOnDemand, &dec);
        if (SUCCEEDED(hr)) hr = dec->GetFrame(0, &fr);
        UINT w = 0, h = 0;
        if (SUCCEEDED(hr)) hr = fr->GetSize(&w, &h);
        if (SUCCEEDED(hr) && (w == 0 || h == 0 || w > kMaxSide || h > kMaxSide)) hr = E_INVALIDARG;
        UINT tw = 0, th = 0;
        if (SUCCEEDED(hr)) {
            // fit: the larger of the two ratios decides, sizes kept even for NV12
            if ((uint64_t)w * PD_H >= (uint64_t)h * PD_W) { tw = PD_W; th = (UINT)((uint64_t)h * PD_W / w); } else { th = PD_H; tw = (UINT)((uint64_t)w * PD_H / h); }
            tw &= ~1u; th &= ~1u; if (tw < 2) tw = 2; if (th < 2) th = 2;
            hr = wic->CreateBitmapScaler(&scaler);
        }
        if (SUCCEEDED(hr)) hr = scaler->Initialize(fr, tw, th, WICBitmapInterpolationModeFant);
        if (SUCCEEDED(hr)) hr = wic->CreateFormatConverter(&conv);
        if (SUCCEEDED(hr)) hr = conv->Initialize(scaler, GUID_WICPixelFormat32bppBGR, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom);
        if (SUCCEEDED(hr)) {
            std::vector<BYTE> bgr((size_t)tw * th * 4);
            hr = conv->CopyPixels(nullptr, tw * 4, (UINT)bgr.size(), bgr.data());
            if (SUCCEEDED(hr)) {
                std::vector<BYTE> out((size_t)PD_W * PD_H * 3 / 2);
                memset(out.data(), 16, (size_t)PD_W * PD_H);                       // black
                memset(out.data() + (size_t)PD_W * PD_H, 128, (size_t)PD_W * PD_H / 2);
                const UINT ox = ((PD_W - tw) / 2) & ~1u, oy = ((PD_H - th) / 2) & ~1u;
                BYTE* yp = out.data(); BYTE* uv = out.data() + (size_t)PD_W * PD_H;
                for (UINT y = 0; y < th; y++) {
                    const BYTE* px = bgr.data() + (size_t)y * tw * 4;
                    BYTE* row = yp + (size_t)(oy + y) * PD_W + ox;
                    for (UINT x = 0; x < tw; x++) {
                        int b = px[x * 4], g = px[x * 4 + 1], r = px[x * 4 + 2];
                        row[x] = (BYTE)(((66 * r + 129 * g + 25 * b + 128) >> 8) + 16);
                    }
                }
                for (UINT y = 0; y < th; y += 2) {
                    const BYTE* a = bgr.data() + (size_t)y * tw * 4; const BYTE* c = a + (size_t)tw * 4;
                    BYTE* row = uv + (size_t)((oy + y) / 2) * PD_W + ox;
                    for (UINT x = 0; x < tw; x += 2) {
                        int b = (a[x * 4] + a[x * 4 + 4] + c[x * 4] + c[x * 4 + 4]) / 4;
                        int g = (a[x * 4 + 1] + a[x * 4 + 5] + c[x * 4 + 1] + c[x * 4 + 5]) / 4;
                        int r = (a[x * 4 + 2] + a[x * 4 + 6] + c[x * 4 + 2] + c[x * 4 + 6]) / 4;
                        row[x] = (BYTE)(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
                        row[x + 1] = (BYTE)(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
                    }
                }
                EnterCriticalSection(&cs_);
                frame_.swap(out); have_ = true; at_ = GetTickCount64();
                if ((++count_ % 150) == 1) FEED_LOG("feed: frame %lu, picture %ux%u", (unsigned long)count_, w, h);
                LeaveCriticalSection(&cs_);
            }
        }
        if (FAILED(hr)) FEED_LOG("feed: could not decode a picture, 0x%08lx", (unsigned long)hr);
        if (conv) conv->Release(); if (scaler) scaler->Release(); if (fr) fr->Release(); if (dec) dec->Release(); if (stream) stream->Release();
    }

    CRITICAL_SECTION cs_;
    HANDLE stop_ = nullptr;
    HANDLE thread_ = nullptr;
    std::vector<BYTE> frame_;
    bool have_ = false;
    ULONGLONG at_ = 0;
    unsigned long count_ = 0;
};
