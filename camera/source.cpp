// Phone Deck Camera: a Windows 11 virtual camera (media source) loaded by Frame Server.
//
// Written from Microsoft's documentation of the Frame Server custom media source and with Microsoft's MIT-licensed
// Windows-Camera "VirtualCamera" sample as the reference for the interface and attribute set (github.com/microsoft/Windows-Camera).
//
// Milestone 1: it only shows a placeholder picture (a dark frame with a moving bar), so the camera can be tested on its own.
// Frame Server runs this as LOCAL SERVICE in session 0: it reads nothing from the user's folders and writes nothing.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <initguid.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfobjects.h>
#include <mferror.h>
#include <mfidl.h>
#include <ks.h>
#include <ksproxy.h>
#include <ksmedia.h>
#include <mfvirtualcamera.h>
#include <new>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include "ids.h"

#pragma comment(lib, "mfplat.lib")
#pragma comment(lib, "mfuuid.lib")
#pragma comment(lib, "mfsensorgroup.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "user32.lib")

// {6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3}
static const GUID CLSID_PhoneDeckCamera = { 0x6A1F3C52, 0x8D47, 0x4B9E, { 0x9C, 0x0A, 0x5D, 0x2E, 0x7B, 0x41, 0xF9, 0xA3 } };

static const LONGLONG FRAME_100NS = 10000000LL / PD_FPS;
static LONG g_objects = 0;

// ---------------------------------------------------------------------------------------------------- debug log (only when built with /DPD_LOG)
#ifdef PD_LOG
static void Log(const char* fmt, ...) {
    char line[400]; va_list ap; va_start(ap, fmt); int n = _vsnprintf_s(line, sizeof line - 2, _TRUNCATE, fmt, ap); va_end(ap);
    if (n < 0) n = (int)strlen(line);
    line[n++] = '\r'; line[n++] = '\n';
    HANDLE f = CreateFileA("C:\\ProgramData\\PhoneDeckCamera\\log.txt", FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f != INVALID_HANDLE_VALUE) { DWORD w; WriteFile(f, line, (DWORD)n, &w, nullptr); CloseHandle(f); }
}
static const char* Name(REFGUID g) { static char b[64]; wchar_t w[64]; StringFromGUID2(g, w, 64); WideCharToMultiByte(CP_ACP, 0, w, -1, b, 64, nullptr, nullptr); return b; }
static HRESULT LogAttr(const char* what, REFGUID k, HRESULT hr) { Log("attr %s %s -> 0x%08lx", what, Name(k), (unsigned long)hr); return hr; }
#define LOGF(...) Log(__VA_ARGS__)
#else
static HRESULT LogAttr(const char*, REFGUID, HRESULT hr) { return hr; }
#define LOGF(...) ((void)0)
#endif


template <class T> static void SafeRelease(T*& p) { if (p) { p->Release(); p = nullptr; } }

// ---------------------------------------------------------------------------------------------------- event queue
// Both classes are event generators backed by an IMFMediaEventQueue.
#define FEED_LOG(...) LOGF(__VA_ARGS__)
#include "feed.h"

#define EVENT_METHODS \
    STDMETHODIMP GetEvent(DWORD flags, IMFMediaEvent** e) override { IMFMediaEventQueue* k = Queue(); if (!k) return MF_E_SHUTDOWN; HRESULT hr = k->GetEvent(flags, e); k->Release(); return hr; } \
    STDMETHODIMP BeginGetEvent(IMFAsyncCallback* cb, IUnknown* st) override { IMFMediaEventQueue* k = Queue(); if (!k) return MF_E_SHUTDOWN; HRESULT hr = k->BeginGetEvent(cb, st); k->Release(); return hr; } \
    STDMETHODIMP EndGetEvent(IMFAsyncResult* r, IMFMediaEvent** e) override { IMFMediaEventQueue* k = Queue(); if (!k) return MF_E_SHUTDOWN; HRESULT hr = k->EndGetEvent(r, e); k->Release(); return hr; } \
    STDMETHODIMP QueueEvent(MediaEventType t, REFGUID ext, HRESULT status, const PROPVARIANT* v) override { IMFMediaEventQueue* k = Queue(); if (!k) return MF_E_SHUTDOWN; HRESULT hr = k->QueueEventParamVar(t, ext, status, v); k->Release(); return hr; }

class Source;

// ---------------------------------------------------------------------------------------------------- the stream
class Stream final : public IMFMediaStream2 {
public:
    Stream(Source* source, IMFStreamDescriptor* descriptor, HRESULT* hr);
    // IUnknown
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == __uuidof(IUnknown) || riid == __uuidof(IMFMediaEventGenerator) || riid == __uuidof(IMFMediaStream) || riid == __uuidof(IMFMediaStream2)) { *ppv = static_cast<IMFMediaStream2*>(this); AddRef(); return S_OK; }
        *ppv = nullptr; return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&ref_); }
    STDMETHODIMP_(ULONG) Release() override { ULONG n = InterlockedDecrement(&ref_); if (!n) delete this; return n; }
    EVENT_METHODS
    STDMETHODIMP GetMediaSource(IMFMediaSource** out) override;
    STDMETHODIMP GetStreamDescriptor(IMFStreamDescriptor** out) override {
        if (!out) return E_POINTER; EnterCriticalSection(&cs_); HRESULT hr = descriptor_ ? S_OK : MF_E_SHUTDOWN; if (SUCCEEDED(hr)) { *out = descriptor_; descriptor_->AddRef(); } LeaveCriticalSection(&cs_); return hr;
    }
    STDMETHODIMP RequestSample(IUnknown* token) override;
    STDMETHODIMP SetStreamState(MF_STREAM_STATE state) override;
    STDMETHODIMP GetStreamState(MF_STREAM_STATE* state) override { if (!state) return E_POINTER; *state = state_; return S_OK; }

    void Start() { EnterCriticalSection(&cs_); selected_ = true; state_ = MF_STREAM_STATE_RUNNING; frame_ = 0; last_ = 0; LeaveCriticalSection(&cs_); QueueEvent(MEStreamStarted, GUID_NULL, S_OK, nullptr); }
    void Stop(bool announce) { EnterCriticalSection(&cs_); selected_ = false; state_ = MF_STREAM_STATE_STOPPED; LeaveCriticalSection(&cs_); if (announce) QueueEvent(MEStreamStopped, GUID_NULL, S_OK, nullptr); }
    bool Selected() const { return selected_; }
    void Shutdown();

private:
    ~Stream() { Shutdown(); delete[] waiting_; DeleteCriticalSection(&cs_); InterlockedDecrement(&g_objects); }
    IMFMediaEventQueue* Queue() { EnterCriticalSection(&cs_); IMFMediaEventQueue* k = queue_; if (k) k->AddRef(); LeaveCriticalSection(&cs_); return k; }
    void Fill(BYTE* nv12);

    LONG ref_ = 1;
    CRITICAL_SECTION cs_;
    IMFMediaEventQueue* queue_ = nullptr;
    IMFStreamDescriptor* descriptor_ = nullptr;
    Source* source_ = nullptr;
    IMFAttributes* attrs_ = nullptr;
    MF_STREAM_STATE state_ = MF_STREAM_STATE_STOPPED;
    bool selected_ = false;
    unsigned frame_ = 0;
    LONGLONG last_ = 0;
    BYTE* waiting_ = nullptr;   // the picture shown while no phone is sending, drawn once
    friend class Source;
};

// ---------------------------------------------------------------------------------------------------- the source
class Source final : public IMFMediaSourceEx, public IMFGetService, public IKsControl, public IMFSampleAllocatorControl {
public:
    static HRESULT Create(IMFAttributes* activateAttributes, Source** out);
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == __uuidof(IUnknown) || riid == __uuidof(IMFMediaEventGenerator) || riid == __uuidof(IMFMediaSource) || riid == __uuidof(IMFMediaSourceEx)) *ppv = static_cast<IMFMediaSourceEx*>(this);
        else if (riid == __uuidof(IMFGetService)) *ppv = static_cast<IMFGetService*>(this);
        else if (riid == __uuidof(IKsControl)) *ppv = static_cast<IKsControl*>(this);
        else if (riid == __uuidof(IMFSampleAllocatorControl)) *ppv = static_cast<IMFSampleAllocatorControl*>(this);
        else { LOGF("Source QI miss %s", Name(riid)); *ppv = nullptr; return E_NOINTERFACE; }
        AddRef(); return S_OK;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&ref_); }
    STDMETHODIMP_(ULONG) Release() override { ULONG n = InterlockedDecrement(&ref_); if (!n) delete this; return n; }
    EVENT_METHODS

    // IMFMediaSource
    STDMETHODIMP GetCharacteristics(DWORD* c) override { if (!c) return E_POINTER; *c = MFMEDIASOURCE_IS_LIVE; return S_OK; }
    STDMETHODIMP CreatePresentationDescriptor(IMFPresentationDescriptor** out) override { LOGF("CreatePresentationDescriptor");
        if (!out) return E_POINTER; EnterCriticalSection(&cs_); HRESULT hr = pd_ ? pd_->Clone(out) : MF_E_SHUTDOWN; LeaveCriticalSection(&cs_); return hr;
    }
    STDMETHODIMP Start(IMFPresentationDescriptor* ppd, const GUID* fmt, const PROPVARIANT* pos) override;
    STDMETHODIMP Stop() override;
    STDMETHODIMP Pause() override { return MF_E_INVALID_STATE_TRANSITION; }
    STDMETHODIMP Shutdown() override;
    // IMFMediaSourceEx
    STDMETHODIMP GetSourceAttributes(IMFAttributes** out) override { LOGF("GetSourceAttributes"); if (!out) return E_POINTER; *out = attrs_; if (attrs_) attrs_->AddRef(); return attrs_ ? S_OK : MF_E_SHUTDOWN; }
    STDMETHODIMP GetStreamAttributes(DWORD id, IMFAttributes** out) override { LOGF("GetStreamAttributes %lu", (unsigned long)id); if (!out) return E_POINTER; if (id != 0 || !stream_) return MF_E_INVALIDSTREAMNUMBER; *out = stream_->attrs_; (*out)->AddRef(); return S_OK; }
    STDMETHODIMP SetD3DManager(IUnknown*) override { return S_OK; }
    // IMFGetService
    STDMETHODIMP GetService(REFGUID s, REFIID r, LPVOID*) override { LOGF("GetService %s %s", Name(s), Name(r)); return MF_E_UNSUPPORTED_SERVICE; }
    // IKsControl: no camera controls are offered
    STDMETHODIMP KsProperty(PKSPROPERTY p, ULONG, LPVOID, ULONG, ULONG*) override { if (p) LOGF("KsProperty %s id %lu", Name(p->Set), (unsigned long)p->Id); return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND); }
    STDMETHODIMP KsMethod(PKSMETHOD, ULONG, LPVOID, ULONG, ULONG*) override { return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND); }
    STDMETHODIMP KsEvent(PKSEVENT, ULONG, LPVOID, ULONG, ULONG*) override { return HRESULT_FROM_WIN32(ERROR_SET_NOT_FOUND); }
    // IMFSampleAllocatorControl: this source makes its own samples
    STDMETHODIMP SetDefaultAllocator(DWORD, IUnknown*) override { return S_OK; }
    STDMETHODIMP GetAllocatorUsage(DWORD id, DWORD* inputId, MFSampleAllocatorUsage* usage) override {
        if (!inputId || !usage) return E_POINTER; *inputId = id; *usage = MFSampleAllocatorUsage_DoesNotAllocate; return S_OK;
    }

private:
    Source() { InitializeCriticalSection(&cs_); InterlockedIncrement(&g_objects); }
    ~Source() { Shutdown(); DeleteCriticalSection(&cs_); InterlockedDecrement(&g_objects); }
    IMFMediaEventQueue* Queue() { EnterCriticalSection(&cs_); IMFMediaEventQueue* k = queue_; if (k) k->AddRef(); LeaveCriticalSection(&cs_); return k; }

    LONG ref_ = 1;
    CRITICAL_SECTION cs_;
    IMFMediaEventQueue* queue_ = nullptr;
    IMFPresentationDescriptor* pd_ = nullptr;
    IMFAttributes* attrs_ = nullptr;
    Stream* stream_ = nullptr;
    bool started_ = false;
    Feed feed_;
    friend class Stream;
};

// ---------------------------------------------------------------------------------------------------- Stream, in full
Stream::Stream(Source* source, IMFStreamDescriptor* descriptor, HRESULT* hr) : source_(source), descriptor_(descriptor) {
    InitializeCriticalSection(&cs_); InterlockedIncrement(&g_objects);
    source_->AddRef(); descriptor_->AddRef();
    *hr = MFCreateEventQueue(&queue_);
    if (SUCCEEDED(*hr)) *hr = MFCreateAttributes(&attrs_, 4);
    if (SUCCEEDED(*hr)) *hr = attrs_->SetGUID(MF_DEVICESTREAM_STREAM_CATEGORY, PINNAME_VIDEO_CAPTURE);
    if (SUCCEEDED(*hr)) *hr = attrs_->SetUINT32(MF_DEVICESTREAM_STREAM_ID, 0);
    if (SUCCEEDED(*hr)) *hr = attrs_->SetUINT32(MF_DEVICESTREAM_FRAMESERVER_SHARED, 1);
    if (SUCCEEDED(*hr)) *hr = attrs_->SetUINT32(MF_DEVICESTREAM_ATTRIBUTE_FRAMESOURCE_TYPES, MFFrameSourceTypes_Color);
    // the same four on the descriptor, as Frame Server reads them from there
    if (SUCCEEDED(*hr)) *hr = descriptor_->SetGUID(MF_DEVICESTREAM_STREAM_CATEGORY, PINNAME_VIDEO_CAPTURE);
    if (SUCCEEDED(*hr)) *hr = descriptor_->SetUINT32(MF_DEVICESTREAM_STREAM_ID, 0);
    if (SUCCEEDED(*hr)) *hr = descriptor_->SetUINT32(MF_DEVICESTREAM_FRAMESERVER_SHARED, 1);
    if (SUCCEEDED(*hr)) *hr = descriptor_->SetUINT32(MF_DEVICESTREAM_ATTRIBUTE_FRAMESOURCE_TYPES, MFFrameSourceTypes_Color);
}

void Stream::Shutdown() {
    EnterCriticalSection(&cs_);
    IMFMediaEventQueue* k = queue_; queue_ = nullptr;
    Source* s = source_; source_ = nullptr;
    SafeRelease(descriptor_); SafeRelease(attrs_);
    LeaveCriticalSection(&cs_);
    if (k) { k->Shutdown(); k->Release(); }
    if (s) s->Release();
}

STDMETHODIMP Stream::GetMediaSource(IMFMediaSource** out) {
    if (!out) return E_POINTER;
    EnterCriticalSection(&cs_);
    HRESULT hr = source_ ? S_OK : MF_E_SHUTDOWN;
    if (SUCCEEDED(hr)) { *out = static_cast<IMFMediaSourceEx*>(source_); source_->AddRef(); }
    LeaveCriticalSection(&cs_);
    return hr;
}

STDMETHODIMP Stream::SetStreamState(MF_STREAM_STATE state) {
    switch (state) {
    case MF_STREAM_STATE_RUNNING: EnterCriticalSection(&cs_); state_ = MF_STREAM_STATE_RUNNING; LeaveCriticalSection(&cs_); return S_OK;
    case MF_STREAM_STATE_STOPPED: EnterCriticalSection(&cs_); state_ = MF_STREAM_STATE_STOPPED; LeaveCriticalSection(&cs_); return S_OK;
    case MF_STREAM_STATE_PAUSED: return state_ == MF_STREAM_STATE_RUNNING ? S_OK : MF_E_INVALID_STATE_TRANSITION;
    default: return MF_E_INVALID_STATE_TRANSITION;
    }
}

// The picture shown while no phone is sending: a dark frame with a few words, drawn once with GDI into memory (no window is needed)
// and turned into NV12. If drawing fails it is plain dark.
static void DrawWaiting(BYTE* nv12) {
    const int w = PD_W, h = PD_H;
    memset(nv12, 20, (size_t)w * h);
    memset(nv12 + (size_t)w * h, 128, (size_t)w * h / 2);
    HDC dc = CreateCompatibleDC(nullptr);
    if (!dc) return;
    BITMAPINFO bi = {}; bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = w; bi.bmiHeader.biHeight = -h; bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32; bi.bmiHeader.biCompression = BI_RGB;
    void* bits = nullptr;
    HBITMAP bmp = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!bmp || !bits) { if (bmp) DeleteObject(bmp); DeleteDC(dc); return; }
    HGDIOBJ old = SelectObject(dc, bmp);
    RECT all = { 0, 0, w, h };
    HBRUSH bg = CreateSolidBrush(RGB(24, 24, 27)); FillRect(dc, &all, bg); DeleteObject(bg);
    SetBkMode(dc, TRANSPARENT);
    struct Line { const wchar_t* text; int height; int weight; COLORREF colour; int top; };
    const Line lines[] = {
        { L"Phone Deck Camera", 56, FW_SEMIBOLD, RGB(236, 236, 240), 270 },
        { L"Waiting for your phone", 34, FW_NORMAL, RGB(160, 160, 170), 350 },
        { L"Open Phone Deck on the phone and turn the camera on", 28, FW_NORMAL, RGB(120, 120, 130), 405 },
    };
    for (const Line& l : lines) {
        HFONT font = CreateFontW(l.height, 0, 0, 0, l.weight, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_DONTCARE, L"Segoe UI");
        HGDIOBJ prev = SelectObject(dc, font);
        SetTextColor(dc, l.colour);
        RECT r = { 0, l.top, w, l.top + l.height * 2 };
        DrawTextW(dc, l.text, -1, &r, DT_CENTER | DT_NOPREFIX | DT_SINGLELINE);
        SelectObject(dc, prev); DeleteObject(font);
    }
    GdiFlush();
    const BYTE* px = (const BYTE*)bits;
    BYTE* uv = nv12 + (size_t)w * h;
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        const BYTE* p = px + ((size_t)y * w + x) * 4;
        nv12[(size_t)y * w + x] = (BYTE)(((66 * p[2] + 129 * p[1] + 25 * p[0] + 128) >> 8) + 16);
    }
    for (int y = 0; y < h; y += 2) for (int x = 0; x < w; x += 2) {
        const BYTE* a = px + ((size_t)y * w + x) * 4; const BYTE* c = a + (size_t)w * 4;
        int b = (a[0] + a[4] + c[0] + c[4]) / 4, g = (a[1] + a[5] + c[1] + c[5]) / 4, r = (a[2] + a[6] + c[2] + c[6]) / 4;
        uv[(size_t)(y / 2) * w + x] = (BYTE)(((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128);
        uv[(size_t)(y / 2) * w + x + 1] = (BYTE)(((112 * r - 94 * g - 18 * b + 128) >> 8) + 128);
    }
    SelectObject(dc, old); DeleteObject(bmp); DeleteDC(dc);
}

void Stream::Fill(BYTE* nv12) {
    if (source_ && source_->feed_.Latest(nv12)) return;   // the phone's picture
    if (!waiting_) { waiting_ = new (std::nothrow) BYTE[(size_t)PD_W * PD_H * 3 / 2]; if (waiting_) DrawWaiting(waiting_); }
    if (waiting_) memcpy(nv12, waiting_, (size_t)PD_W * PD_H * 3 / 2);
    else { memset(nv12, 20, (size_t)PD_W * PD_H); memset(nv12 + (size_t)PD_W * PD_H, 128, (size_t)PD_W * PD_H / 2); }
}

STDMETHODIMP Stream::RequestSample(IUnknown* token) {
    LOGF("RequestSample");
    EnterCriticalSection(&cs_);
    if (!queue_) { LeaveCriticalSection(&cs_); return MF_E_SHUTDOWN; }
    if (state_ != MF_STREAM_STATE_RUNNING) { LeaveCriticalSection(&cs_); return MF_E_INVALIDREQUEST; }
    // keep to the frame rate: Frame Server asks as fast as it is answered
    LONGLONG now = MFGetSystemTime();
    LONGLONG wait = last_ ? last_ + FRAME_100NS - now : 0;
    LeaveCriticalSection(&cs_);
    if (wait > 0 && wait <= FRAME_100NS) Sleep((DWORD)(wait / 10000));

    const DWORD size = PD_W * PD_H * 3 / 2;
    IMFMediaBuffer* buffer = nullptr; IMFSample* sample = nullptr;
    HRESULT hr = MFCreateMemoryBuffer(size, &buffer);
    if (SUCCEEDED(hr)) { BYTE* data = nullptr; hr = buffer->Lock(&data, nullptr, nullptr); if (SUCCEEDED(hr)) { EnterCriticalSection(&cs_); Fill(data); frame_++; last_ = MFGetSystemTime(); LeaveCriticalSection(&cs_); buffer->Unlock(); } }
    if (SUCCEEDED(hr)) hr = buffer->SetCurrentLength(size);
    if (SUCCEEDED(hr)) hr = MFCreateSample(&sample);
    if (SUCCEEDED(hr)) hr = sample->AddBuffer(buffer);
    if (SUCCEEDED(hr)) hr = sample->SetSampleTime(MFGetSystemTime());
    if (SUCCEEDED(hr)) hr = sample->SetSampleDuration(FRAME_100NS);
    if (SUCCEEDED(hr) && token) hr = sample->SetUnknown(MFSampleExtension_Token, token);
    if (SUCCEEDED(hr)) {
        IMFMediaEventQueue* k = Queue();
        hr = k ? k->QueueEventParamUnk(MEMediaSample, GUID_NULL, S_OK, sample) : MF_E_SHUTDOWN;
        SafeRelease(k);
    }
    SafeRelease(sample); SafeRelease(buffer);
    return hr;
}

// ---------------------------------------------------------------------------------------------------- Source, in full
static HRESULT MakeMediaType(IMFMediaType** out) {
    IMFMediaType* t = nullptr;
    HRESULT hr = MFCreateMediaType(&t);
    if (FAILED(hr)) return hr;
    hr = t->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    if (SUCCEEDED(hr)) hr = t->SetGUID(MF_MT_SUBTYPE, MFVideoFormat_NV12);
    if (SUCCEEDED(hr)) hr = MFSetAttributeSize(t, MF_MT_FRAME_SIZE, PD_W, PD_H);
    if (SUCCEEDED(hr)) hr = MFSetAttributeRatio(t, MF_MT_FRAME_RATE, PD_FPS, 1);
    if (SUCCEEDED(hr)) hr = MFSetAttributeRatio(t, MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    if (SUCCEEDED(hr)) hr = t->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    if (SUCCEEDED(hr)) hr = t->SetUINT32(MF_MT_ALL_SAMPLES_INDEPENDENT, TRUE);
    if (SUCCEEDED(hr)) hr = t->SetUINT32(MF_MT_DEFAULT_STRIDE, PD_W);
    if (SUCCEEDED(hr)) hr = t->SetUINT32(MF_MT_SAMPLE_SIZE, PD_W * PD_H * 3 / 2);
    if (SUCCEEDED(hr)) hr = t->SetUINT32(MF_MT_AVG_BITRATE, (UINT32)((UINT64)PD_W * PD_H * 12 * PD_FPS));
    if (FAILED(hr)) { t->Release(); return hr; }
    *out = t;
    return S_OK;
}

HRESULT Source::Create(IMFAttributes* activateAttributes, Source** out) {
    Source* s = new (std::nothrow) Source();
    if (!s) return E_OUTOFMEMORY;
    IMFMediaType* type = nullptr; IMFStreamDescriptor* sd = nullptr; IMFMediaTypeHandler* handler = nullptr;
    IMFSensorProfileCollection* profiles = nullptr; IMFSensorProfile* legacy = nullptr;
    HRESULT hr = MFCreateEventQueue(&s->queue_);
    if (SUCCEEDED(hr)) hr = MFCreateAttributes(&s->attrs_, 2);
    if (SUCCEEDED(hr) && activateAttributes) hr = activateAttributes->CopyAllItems(s->attrs_);
    // the two sensor profiles Microsoft's sample publishes: the "legacy" one is mandatory (up to 30 fps on stream 0), the high-frame-rate one only admits 60 fps and over
    IMFSensorProfile* fast = nullptr;
    if (SUCCEEDED(hr)) hr = MFCreateSensorProfileCollection(&profiles);
    if (SUCCEEDED(hr)) hr = MFCreateSensorProfile(KSCAMERAPROFILE_Legacy, 0, nullptr, &legacy);
    if (SUCCEEDED(hr)) hr = legacy->AddProfileFilter(0, L"((RES==;FRT<=30,1;SUT==))");
    if (SUCCEEDED(hr)) hr = profiles->AddProfile(legacy);
    if (SUCCEEDED(hr)) hr = MFCreateSensorProfile(KSCAMERAPROFILE_HighFrameRate, 0, nullptr, &fast);
    if (SUCCEEDED(hr)) hr = fast->AddProfileFilter(0, L"((RES==;FRT>=60,1;SUT==))");
    if (SUCCEEDED(hr)) hr = profiles->AddProfile(fast);
    SafeRelease(fast);
    if (SUCCEEDED(hr)) hr = s->attrs_->SetUnknown(MF_DEVICEMFT_SENSORPROFILE_COLLECTION, profiles);
    if (SUCCEEDED(hr)) hr = MakeMediaType(&type);
    if (SUCCEEDED(hr)) hr = MFCreateStreamDescriptor(0, 1, &type, &sd);
    if (SUCCEEDED(hr)) hr = sd->GetMediaTypeHandler(&handler);
    if (SUCCEEDED(hr)) hr = handler->SetCurrentMediaType(type);
    if (SUCCEEDED(hr)) { s->stream_ = new (std::nothrow) Stream(s, sd, &hr); if (!s->stream_) hr = E_OUTOFMEMORY; }
    if (SUCCEEDED(hr)) hr = MFCreatePresentationDescriptor(1, &sd, &s->pd_);
    if (SUCCEEDED(hr)) hr = s->pd_->SelectStream(0);
    SafeRelease(handler); SafeRelease(sd); SafeRelease(type); SafeRelease(legacy); SafeRelease(profiles);
    if (FAILED(hr)) { s->Release(); return hr; }
    *out = s;
    return S_OK;
}

STDMETHODIMP Source::Start(IMFPresentationDescriptor* ppd, const GUID* fmt, const PROPVARIANT*) {
    LOGF("Source::Start");
    if (!ppd) return E_INVALIDARG;
    if (fmt && *fmt != GUID_NULL) return MF_E_UNSUPPORTED_TIME_FORMAT;
    EnterCriticalSection(&cs_);
    if (!queue_ || !stream_) { LeaveCriticalSection(&cs_); return MF_E_SHUTDOWN; }
    HRESULT hr = S_OK;
    DWORD count = 0;
    ppd->GetStreamDescriptorCount(&count);
    for (DWORD i = 0; i < count && SUCCEEDED(hr); i++) {
        BOOL selected = FALSE; IMFStreamDescriptor* sd = nullptr;
        hr = ppd->GetStreamDescriptorByIndex(i, &selected, &sd);
        if (FAILED(hr)) break;
        DWORD id = 0; sd->GetStreamIdentifier(&id); sd->Release();
        if (id != 0) continue;
        if (selected) {
            const bool was = stream_->Selected();
            pd_->SelectStream(0);
            IMFMediaStream* ms = stream_;
            hr = queue_->QueueEventParamUnk(was ? MEUpdatedStream : MENewStream, GUID_NULL, S_OK, ms);
            if (SUCCEEDED(hr)) stream_->Start();
        } else if (stream_->Selected()) {
            pd_->DeselectStream(0);
            stream_->Stop(false);
        }
    }
    if (SUCCEEDED(hr)) {
        PROPVARIANT start; PropVariantInit(&start); start.vt = VT_I8; start.hVal.QuadPart = MFGetSystemTime();
        hr = queue_->QueueEventParamVar(MESourceStarted, GUID_NULL, S_OK, &start);
        started_ = SUCCEEDED(hr);
    }
    LeaveCriticalSection(&cs_);
    if (SUCCEEDED(hr)) feed_.Start();
    return hr;
}

STDMETHODIMP Source::Stop() {
    LOGF("Source::Stop");
    EnterCriticalSection(&cs_);
    if (!queue_ || !stream_) { LeaveCriticalSection(&cs_); return MF_E_SHUTDOWN; }
    if (!started_) { LeaveCriticalSection(&cs_); return MF_E_INVALID_STATE_TRANSITION; }
    stream_->Stop(true);
    pd_->DeselectStream(0);
    started_ = false;
    PROPVARIANT stop; PropVariantInit(&stop); stop.vt = VT_I8; stop.hVal.QuadPart = MFGetSystemTime();
    HRESULT hr = queue_->QueueEventParamVar(MESourceStopped, GUID_NULL, S_OK, &stop);
    LeaveCriticalSection(&cs_);
    feed_.Stop();
    return hr;
}

STDMETHODIMP Source::Shutdown() {
    LOGF("Source::Shutdown");
    EnterCriticalSection(&cs_);
    IMFMediaEventQueue* k = queue_; queue_ = nullptr;
    Stream* st = stream_; stream_ = nullptr;
    SafeRelease(pd_); SafeRelease(attrs_);
    started_ = false;
    LeaveCriticalSection(&cs_);
    feed_.Stop();
    if (k) { k->Shutdown(); k->Release(); }
    if (st) { st->Shutdown(); st->Release(); }
    return S_OK;
}

// ---------------------------------------------------------------------------------------------------- the class Frame Server creates
// It asks for an IMFActivate, which it fills with its settings; ActivateObject then makes the media source.
class Activate final : public IMFActivate {
public:
    Activate() { InterlockedIncrement(&g_objects); }
    // Frame Server asks for this one first; Microsoft's sample sets it too (this source offers no associated camera of its own)
    HRESULT Init() { HRESULT hr = MFCreateAttributes(&a_, 4); if (SUCCEEDED(hr)) hr = a_->SetUINT32(MF_VIRTUALCAMERA_PROVIDE_ASSOCIATED_CAMERA_SOURCES, 1); return hr; }
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == __uuidof(IUnknown) || riid == __uuidof(IMFAttributes) || riid == __uuidof(IMFActivate)) { *ppv = static_cast<IMFActivate*>(this); AddRef(); return S_OK; }
        LOGF("Activate QI miss %s", Name(riid)); *ppv = nullptr; return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&ref_); }
    STDMETHODIMP_(ULONG) Release() override { ULONG n = InterlockedDecrement(&ref_); if (!n) delete this; return n; }
    // IMFActivate
    STDMETHODIMP ActivateObject(REFIID riid, void** ppv) override {
        LOGF("ActivateObject %s", Name(riid));
        Source* s = nullptr;
        HRESULT hr = Source::Create(a_, &s);
        LOGF("Source::Create -> 0x%08lx", (unsigned long)hr);
        if (SUCCEEDED(hr)) { hr = s->QueryInterface(riid, ppv); s->Release(); }
        LOGF("ActivateObject -> 0x%08lx", (unsigned long)hr);
        return hr;
    }
    STDMETHODIMP ShutdownObject() override { return S_OK; }
    STDMETHODIMP DetachObject() override { return E_NOTIMPL; }
    // IMFAttributes: all of it is the inner store
    STDMETHODIMP GetItem(REFGUID k, PROPVARIANT* v) override { return LogAttr("GetItem", k, a_->GetItem(k, v)); }
    STDMETHODIMP GetItemType(REFGUID k, MF_ATTRIBUTE_TYPE* t) override { return LogAttr("GetItemType", k, a_->GetItemType(k, t)); }
    STDMETHODIMP CompareItem(REFGUID k, REFPROPVARIANT v, BOOL* r) override { return LogAttr("CompareItem", k, a_->CompareItem(k, v, r)); }
    STDMETHODIMP Compare(IMFAttributes* o, MF_ATTRIBUTES_MATCH_TYPE t, BOOL* r) override { return a_->Compare(o, t, r); }
    STDMETHODIMP GetUINT32(REFGUID k, UINT32* v) override { return LogAttr("GetUINT32", k, a_->GetUINT32(k, v)); }
    STDMETHODIMP GetUINT64(REFGUID k, UINT64* v) override { return LogAttr("GetUINT64", k, a_->GetUINT64(k, v)); }
    STDMETHODIMP GetDouble(REFGUID k, double* v) override { return LogAttr("GetDouble", k, a_->GetDouble(k, v)); }
    STDMETHODIMP GetGUID(REFGUID k, GUID* v) override { return LogAttr("GetGUID", k, a_->GetGUID(k, v)); }
    STDMETHODIMP GetStringLength(REFGUID k, UINT32* n) override { return LogAttr("GetStringLength", k, a_->GetStringLength(k, n)); }
    STDMETHODIMP GetString(REFGUID k, LPWSTR b, UINT32 n, UINT32* l) override { return LogAttr("GetString", k, a_->GetString(k, b, n, l)); }
    STDMETHODIMP GetAllocatedString(REFGUID k, LPWSTR* b, UINT32* l) override { return LogAttr("GetAllocatedString", k, a_->GetAllocatedString(k, b, l)); }
    STDMETHODIMP GetBlobSize(REFGUID k, UINT32* n) override { return LogAttr("GetBlobSize", k, a_->GetBlobSize(k, n)); }
    STDMETHODIMP GetBlob(REFGUID k, UINT8* b, UINT32 n, UINT32* l) override { return LogAttr("GetBlob", k, a_->GetBlob(k, b, n, l)); }
    STDMETHODIMP GetAllocatedBlob(REFGUID k, UINT8** b, UINT32* n) override { return LogAttr("GetAllocatedBlob", k, a_->GetAllocatedBlob(k, b, n)); }
    STDMETHODIMP GetUnknown(REFGUID k, REFIID r, LPVOID* v) override { return LogAttr("GetUnknown", k, a_->GetUnknown(k, r, v)); }
    STDMETHODIMP SetItem(REFGUID k, REFPROPVARIANT v) override { return LogAttr("SetItem", k, a_->SetItem(k, v)); }
    STDMETHODIMP DeleteItem(REFGUID k) override { return a_->DeleteItem(k); }
    STDMETHODIMP DeleteAllItems() override { return a_->DeleteAllItems(); }
    STDMETHODIMP SetUINT32(REFGUID k, UINT32 v) override { return LogAttr("SetUINT32", k, a_->SetUINT32(k, v)); }
    STDMETHODIMP SetUINT64(REFGUID k, UINT64 v) override { return LogAttr("SetUINT64", k, a_->SetUINT64(k, v)); }
    STDMETHODIMP SetDouble(REFGUID k, double v) override { return LogAttr("SetDouble", k, a_->SetDouble(k, v)); }
    STDMETHODIMP SetGUID(REFGUID k, REFGUID v) override { return LogAttr("SetGUID", k, a_->SetGUID(k, v)); }
    STDMETHODIMP SetString(REFGUID k, LPCWSTR v) override { return LogAttr("SetString", k, a_->SetString(k, v)); }
    STDMETHODIMP SetBlob(REFGUID k, const UINT8* b, UINT32 n) override { return LogAttr("SetBlob", k, a_->SetBlob(k, b, n)); }
    STDMETHODIMP SetUnknown(REFGUID k, IUnknown* v) override { return LogAttr("SetUnknown", k, a_->SetUnknown(k, v)); }
    STDMETHODIMP LockStore() override { return a_->LockStore(); }
    STDMETHODIMP UnlockStore() override { return a_->UnlockStore(); }
    STDMETHODIMP GetCount(UINT32* n) override { return a_->GetCount(n); }
    STDMETHODIMP GetItemByIndex(UINT32 i, GUID* k, PROPVARIANT* v) override { return a_->GetItemByIndex(i, k, v); }
    STDMETHODIMP CopyAllItems(IMFAttributes* d) override { return a_->CopyAllItems(d); }
private:
    ~Activate() { SafeRelease(a_); InterlockedDecrement(&g_objects); }
    LONG ref_ = 1;
    IMFAttributes* a_ = nullptr;
};

class Factory final : public IClassFactory {
public:
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == __uuidof(IUnknown) || riid == __uuidof(IClassFactory)) { *ppv = static_cast<IClassFactory*>(this); AddRef(); return S_OK; }
        *ppv = nullptr; return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return 2; }   // one static instance
    STDMETHODIMP_(ULONG) Release() override { return 1; }
    STDMETHODIMP CreateInstance(IUnknown* outer, REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        Activate* a = new (std::nothrow) Activate();
        if (!a) return E_OUTOFMEMORY;
        HRESULT hr = a->Init();
        if (SUCCEEDED(hr)) hr = a->QueryInterface(riid, ppv);
        a->Release();
        return hr;
    }
    STDMETHODIMP LockServer(BOOL lock) override { if (lock) InterlockedIncrement(&g_objects); else InterlockedDecrement(&g_objects); return S_OK; }
};
static Factory g_factory;

STDAPI DllGetClassObject(REFCLSID clsid, REFIID riid, void** ppv) {
    LOGF("DllGetClassObject %s %s", Name(clsid), Name(riid));
    if (clsid != CLSID_PhoneDeckCamera) return CLASS_E_CLASSNOTAVAILABLE;
    return g_factory.QueryInterface(riid, ppv);
}
STDAPI DllCanUnloadNow() { return g_objects == 0 ? S_OK : S_FALSE; }
