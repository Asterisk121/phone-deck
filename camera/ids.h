#pragma once
// The media source's class id. It is registered under HKLM (Frame Server runs as LOCAL SERVICE and cannot see HKCU).
#define PD_CAMERA_CLSID_STR L"{6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3}"
#define PD_CAMERA_NAME L"Phone Deck Camera"
#define PD_W 1280
#define PD_H 720
#define PD_FPS 30

// the agent serves this pipe while the phone camera is on; the camera only reads it
#define PD_PIPE L"\\\\.\\pipe\\PhoneDeckCamera"
