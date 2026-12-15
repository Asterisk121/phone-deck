# Phone camera as a PC webcam, and a settings reorganisation (asked 2026-12-15)

Both asked together; the order is settings first (bounded, settles where the camera card lives), then the camera (many unknowns). One branch each, commit each before starting the other. Weekly usage was 58% when this started; the owner said to build it anyway.

## Settings reorganisation
- Keep working: `location.hash` tab ids, `SUBS` card lists, every `INDEX` entry (tab and card), `goToCard`, Home links. UI only; config keys stay.
- PC: the Phone tab becomes two groups. Connect: USB cable, Wi-Fi, Your phones. Use the phone as: Second screen, Speaker, Microphone, Webcam (each its own choice, not four cards stacked).
- Phone: the web sheet (App.tsx) and the native sheet (NativeSettings.kt) change together. The native one can only be seen on a phone after a signed release.
- Run impeccable and unslop (skills, not only `detect`) and look at the PC Settings in the browser pane.

## Camera: the shape
1. Phone (Kotlin, like PhoneMic.kt): Camera2/CameraX, JPEG frames about 720p at 15 to 30 fps, chunked POST to `/api/camera/stream`, repeated every few minutes, stopped in onPause. CAMERA permission; camera feature `required="false"`.
2. Agent: a `CameraHub` like `MicHub` (one phone, 409 busy, 404 off, `need(admin, device)`, audit). The switch is `controls.phoneCamera` (`controls.cameraAccess` already exists for the privacy switch). Frames go to the virtual camera through a named pipe the agent serves.
3. Virtual camera (C++, MSVC 14.44 and Windows SDK 10.0.26100 are installed, `mfvirtualcamera.h` exists): a DLL media source that reads JPEGs from the pipe, decodes with WIC, outputs NV12, and shows a placeholder frame ("Open Phone Deck on the phone") when no phone is sending; plus a small exe that calls `MFCreateVirtualCamera` while the switch is on (session lifetime). Both built in `build-release.ps1`.

## Phone settings for the camera (owner's requests)
- Works from any page in the app; no camera tab. Runs only while Phone Deck is open and the screen is on (stops in onPause); suggest Keep the screen on.
- A choice of front or back camera in the app's settings (native Sound/Camera section) and the phone page's sheet; it can be changed while filming (the camera restarts on the new one) and is remembered on the phone.

## Check from the docs before writing code
- Is the media source CLSID registered in HKLM (a per-user entry is probably not seen by the Frame Server service)?
- Frame Server probably runs the DLL as LOCAL SERVICE, which cannot read `%LOCALAPPDATA%\Programs\Phone Deck`: the elevated step likely has to copy the DLL to a machine-wide folder and register it there.
- The service must be able to open the pipe (read-only; default DACL gives Everyone read).
- Which lifetime/access combinations need admin? Session lifetime with current-user access should need none, so only registration does.

## Constraints
- Windows 11 only; the card must say so on Windows 10.
- The admin step is a Settings button like Install VB-CABLE: fixed paths, `-Verb RunAs`, the owner approves UAC. Plan an uninstall path (the per-user uninstaller cannot remove HKLM entries). Version the DLL; Settings shows "Update the phone camera" when stale (Frame Server may hold the file locked).
- The DLL runs inside a Windows service: treat pipe bytes as untrusted, bound lengths, cap image size.
- Copying code from a public sample needs the owner's OK to download (name, source, size) and a licence check; the repo is public.

## Milestones (commit each)
1. DLL and exe with only the placeholder frame; register after UAC; it must appear in the Windows Camera app and in a browser's getUserMedia. If not, nothing else matters.
2. The agent feeds a JPEG from disk through the pipe.
3. The phone stream. Only testable after a signed release.

## Milestone 1 result (2026-12-15): WORKS
- Cause of the earlier MF_E_NOT_FOUND (0xC00D36D5): the sensor profile was built wrongly. `MFCreateSensorProfile(..., filter, ...)` with the filter string is not enough; Microsoft's sample (microsoft/Windows-Camera, Samples/VirtualCamera, MIT) passes nullptr and calls `AddProfileFilter(0, L"((RES==;FRT<=30,1;SUT==))")`, and publishes TWO profiles (Legacy <=30 fps, HighFrameRate >=60 fps). `source.cpp` now does the same.
- Also set: activate attribute `MF_VIRTUALCAMERA_PROVIDE_ASSOCIATED_CAMERA_SOURCES = 1`.
- Verified: holder starts the camera (Session/CurrentUser, and System/AllUsers as administrator); "Phone Deck Camera" appears in the Windows Camera app (user confirmed) with the placeholder picture. Unsigned DLL loads fine on this PC (Windows 11 10.0.26300).
- Not yet tried: a browser getUserMedia page, a video-call app.
- Next: milestone 2 (agent CameraHub + named pipe, DLL shows phone frames), then phone sender, settings, widgets, installer.
