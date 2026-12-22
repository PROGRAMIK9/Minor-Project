# PipeLab XR (Unity 2022.3 LTS)

PipeLab XR is the PipeLab simulation in your room, on three kinds of device:

| Device | How it joins | How the model is placed | How you use it |
| --- | --- | --- | --- |
| **Phone** (Android 7+ with ARCore, iPhone with ARKit) | Scan the web's "On device" QR code with the camera app | The printed marker, or tap a floor or table | Tap a part to select it, tap a valve or tap to open or shut it, pinch to resize, buttons along the bottom |
| **HoloLens 2** | Look at the same QR code | The QR code itself | Hand ray and pinch: a short pinch is a tap, pinch and drag moves a part; the menu follows you |
| **XREAL One Pro** (with Beam Pro) | Scan the QR code with the Beam Pro | The printed marker (with XREAL Eye), else floating ahead | Controller ray, the same as HoloLens |

Every change goes through the PipeLab service, so the web editor and every device stay in step:

- Edits appear everywhere in the order the service recorded them.
- A device that missed events (Wi-Fi roaming, sleep) replays them when it reconnects.
- A move based on an old copy is refused. The device keeps the other person's version and names them ("Ball Valve was changed by Ravi; theirs is kept").
- The web's sync chip names each connected device ("Synced · HoloLens 2"), and the log notes when one connects.

The simulation runs in the service: EPANET for water and petroleum liquids, the compressible solver for fuel gas. Devices show the same results as the web: cividis colouring by pressure, velocity, flow or head loss; the fluid's colour moving through the pipes; jets, pools and gas haze at leaks; and a red ring around anything flammable.

## Layout

```
Assets/PipeLab/
  Core/        engine-free C#: API models, event mirror, revision-checked writes,
               presence, the catalogue, port geometry (three.js XYZ Euler order)
  Runtime/     Unity: HTTP and WebSocket adapters, the twin (parts built to the
               web's dimensions), leaks, menus, marker registration
  Devices/
    AR/        AR Foundation image tracking (phones, XREAL)
    Phone/     touch input, tap-to-place, pinch
    XR/        XR Interaction Toolkit: hand rays and controllers, the follow menu
    HoloLens/  Mixed Reality OpenXR QR codes (join and anchor)
    Xreal/     3DoF fallback when no marker is seen
  Editor/      PipeLab menu: sync shared files, player settings, create scenes
  Tests/Editor EditMode tests (also run outside Unity, below)
Core.Tests/    the same tests with dotnet, no editor needed
Tools/LiveSync a console "device" that checks sync against a running service
```

Each device folder compiles only when its SDK is installed (assembly `versionDefines`), so the project opens with any subset.

## 1. Run the service on your Wi-Fi

Devices can't reach `localhost`. Start the API so it listens on the network:

```sh
cd backend
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Then allow port 8000 through the computer's firewall. In the web editor, open **On device**. The service finds the computer's Wi-Fi address itself and checks that it answers there. If it only answers this computer, the dialog says so and shows the command above. You can also type an address, for example a tunnel.

The QR code holds an ordinary web link, `http://192.168.1.20:8000/join?project=<id>`. Phone cameras open web links reliably but often ignore custom schemes. The service's page at that link opens the app through `pipelab://join?…`, using an Android intent on Android. HoloLens 2 decodes the same link straight from the code. The app accepts either form, or a link pasted into its Join field. It refuses a `localhost` link with a message, since only the computer running PipeLab can use it.

Under Docker, set `PIPELAB_PUBLIC_URL=http://<Wi-Fi address>:8000`: a container can't see the host's address.

## 2. Open the project

1. Install Unity **2022.3 LTS** (2022.3.62f1 is pinned in `ProjectSettings/ProjectVersion.txt`). Add these modules: **Android Build Support** (phones, XREAL), **iOS Build Support** (iPhone, which needs a Mac with Xcode), and **Universal Windows Platform Build Support** (HoloLens 2, which needs Visual Studio 2022 with the UWP and C++ workloads).
2. Open `unity/PipeLabXR`. The Package Manager installs `Packages/manifest.json`, which includes:
   - AR Foundation, ARCore and ARKit 5.1;
   - XR Interaction Toolkit 2.5, OpenXR 1.10 and XR Plug-in Management;
   - the Input System, Newtonsoft JSON, URP 14;
   - NativeWebSocket from git.
3. Run **PipeLab › Sync shared files**. It does three things:
   - copies `shared/catalog.json` and the marker into the project;
   - builds the AR reference image library (one image, "PipeLab marker", 0.15 m);
   - creates the base materials for your render pipeline.

   This also runs before every build, so a build never ships a stale catalogue. If you switch between the built-in pipeline and URP, run it again.
4. Run **PipeLab › Configure player settings**. It sets:
   - plain HTTP on the LAN;
   - the `pipelab://` link on Android, iOS and UWP;
   - camera permission text;
   - ARCore's requirements: API 24, ARM64, IL2CPP, OpenGL ES 3;
   - HoloLens capabilities: WebCam, private network, spatial perception;
   - both input systems.
5. Run **PipeLab › Create scenes**. It writes `Assets/PipeLab/Scenes/{Phone, HoloLens, Xreal, Preview}.unity` and lists them in Build Settings. Run it again after installing an SDK and the scene picks it up.

**Preview** needs no device. Press Play, paste a join link (or set *Project Id* on the PipeLab object) and the shared project appears. Click parts to toggle valves, use the bottom buttons to simulate, and watch the web update.

## 3. Per device

### Phone (Android and iOS)

1. In **Project Settings › XR Plug-in Management**, tick **ARCore** on the Android tab and **ARKit** on the iOS tab.
2. Build Settings: put only **Phone** in the scene list, then Build and Run. On iOS, open the Xcode project, set your signing team, and run it.
3. Point the phone's camera app at the web's QR code. It opens PipeLab XR on the project, and the app remembers the last project.
   - Some Android camera apps don't open custom links. If yours doesn't, copy the link from the web and paste it into the app's Join field.
4. Lay the printed marker flat (see "The printed sheet" below) and point the phone at it. Or tap a detected table or floor to stand the model there.
   - The phone starts at 1:10 (tabletop). Pinch to resize.

### HoloLens 2

1. Open the **Mixed Reality Feature Tool** ([download](https://aka.ms/mrfeaturetool)), point it at `unity/PipeLabXR`, and add:
   - **Mixed Reality OpenXR Plugin** (1.9 or later, for `ARMarkerManager` QR tracking);
   - **MRTK3**: MRTK Core Definitions, MRTK Input, MRTK UX Core, Spatial Manipulation.
2. **XR Plug-in Management**, UWP tab: tick **OpenXR** and the **Microsoft HoloLens** feature group, including **Hand Tracking** and **Motion Controller Model**.
3. Run **PipeLab › Create scenes** again. The HoloLens scene now uses the *MRTK XR Rig* and adds the QR marker manager to it.
4. Build Settings: **Universal Windows Platform**, architecture **ARM64**, only **HoloLens** in the list. Build, open the solution in Visual Studio, choose **Release / ARM64 / Device**, and deploy over USB or Wi-Fi.
5. Print the sheet and look at the QR code. The headset joins the project and stands the model on the code.
   - The code's axes are not documented, so check the model against the printed arrow on first use. If it is turned, press **Turn 90°** on the menu. The device remembers the correction.

### XREAL One Pro

1. Download the **XREAL SDK** (3.1 or later, Unity 2022.3) from the XREAL developer site. In Package Manager, choose **Add package from tarball**.
2. **XR Plug-in Management**, Android tab: tick **XREAL** and untick ARCore. ARCore stays on for the separate phone build, so switch between the two when you change builds.
3. Run **PipeLab › Create scenes** again, then build **Xreal** for Android (ARM64) and install it on the Beam Pro.
4. Scan the QR code with the Beam Pro, put the glasses on, and look at the printed marker.
   - Image tracking needs the XREAL Eye camera. Without it the glasses track rotation only, so after a few seconds the model floats ahead of you at tabletop size.

## The printed sheet

In the web editor, choose **On device › Print marker sheet** and print it at **100%** scale. It holds two squares:

- **Phone and XREAL marker, 150 mm**: the same image for every project. It is built into the app's reference library. The generator is `shared/marker/make_marker.py`.
- **HoloLens code, 70 mm**: the project's join link.

To place the model, lay the square for your device flat where the web grid's centre should be. The arrow points to the back of the scene, which is the web's −Z, away from the default camera. One scene unit is one metre at life size.

## Tests

```sh
dotnet test unity/PipeLabXR/Core.Tests      # 28 tests, C# 9 like Unity; also run in CI
```

The tests check:

- the port positions in `shared/fixtures/port-world-positions.json`, the fixture the web and service also test against;
- the Unity left-handed conversion;
- event ordering, duplicates, gaps and resets;
- conflicts naming the editor;
- the presence rules;
- the catalogue's fluids and sizes.

The same files run in Unity's Test Runner (EditMode).

To check sync against a running service without a headset:

```sh
dotnet run --project unity/PipeLabXR/Tools/LiveSync -- http://localhost:8000 <project-id> [--hold 20]
```

It joins as a Unity client and checks these steps:

1. It opens a valve and sees its own event come back in order.
2. An edit from another client arrives on the device.
3. A stale write is refused, and the device keeps the other person's version.
4. It puts the valve back as it was.

With `--hold`, it stays joined, so you can watch the web's sync chip name it and the log show "Console connected".

## What is checked, and what isn't

The Core compiles and passes its tests on .NET 8. Core and Runtime type-check against the Unity engine reference assemblies. `LiveSync` was run against the service while a browser watched, and the device's change appeared on the web.

These still need a Unity editor and the devices:

- the editor scripts;
- the AR, XR, HoloLens and XREAL layers, which depend on their SDKs;
- the scenes these produce.

The first time you open the project, check the Console for compile errors.
