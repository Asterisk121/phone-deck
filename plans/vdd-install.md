# Virtual display inside Phone Deck (beta.8)

Asked 2026-12-14: "I want this vdd to be installed in phone deck".

1. Display choice: one list of displays (DXGI output index matched by name, virtual flag), one picker used by both
   the capture and the mouse. Auto = virtual display first, else the second screen. Setting `controls.screenDisplay`.
2. Bundle `VirtualDisplayDriver-x64.Driver.Only.zip` (release 26.12.3, 189381 bytes,
   sha256 9238068c6288e05445381e7bfb111d71e1a554d44f5f9293d5156d181c83c066, MIT, ship its licence).
   Ask the owner before downloading. Read the .inf for hardware ID and minimum Windows before writing install code.
3. Show "installed" and no button if an MttVDD device exists (this PC has oem65.inf already).
4. Install: elevated with UAC, only from signed-in Settings, never the phone, audit-logged. Find out how the VDD
   project creates the root device (don't invent it). Verify hash and SignPath signer; check the display count rose.
5. Settings card: status, install, display choice, plain warnings. Run impeccable and unslop.

Cannot be tested here: a fresh install, three displays.

## Status 2026-12-14
Done: display picker, bundled driver, install button, card polish (rendered with faked data), 342 tests.
Pending: dry run of the UAC prompt (installs nothing: installDriver(root, undefined, 'exit 4')), commit, beta.8
release (bump agent/package.json and Android versionCode 8, user signs APK and sums).
Never tested: a real fresh install, three displays. This PC already has the driver (oem65.inf).
Dry run 2026-12-14: the admin prompt opened and the elevated exit code came back (unsigned, 4). Release not asked for yet.
