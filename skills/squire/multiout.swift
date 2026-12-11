// multiout -- create the Multi-Output Device squire's meeting mode needs, without the GUI.
//
//   swift multiout.swift --use      build it around whatever you are listening
//                                   to right now, and switch to it
//   swift multiout.swift --remove   switch back to what you were using, delete it
//   swift multiout.swift --status   what is happening right now
//
// It is built fresh on every --use, around **the output device that is default at
// that moment** -- speakers, AirPods, a monitor, a dock. Hardcoding the built-in
// speakers would send a meeting to the laptop grille while the user sat there in
// earbuds hearing nothing, which is worse than not running at all.
//
// Capturing system audio on macOS means routing output through BlackHole, but
// routing output through BlackHole alone means you stop hearing it. A
// Multi-Output Device sends the same stream to the speakers AND to BlackHole, so
// the meeting is audible and capturable at once. Audio MIDI Setup builds these
// by hand; this is the same object, made by the same API it uses -- an aggregate
// device with the "stacked" flag, which is what "Multi-Output" actually means.
//
// Known cost, inherent to multi-output devices and not to this script: the
// volume keys stop working while one is the output device. Adjust volume at the
// source app instead.

import CoreAudio
import Foundation

let NAME = "Squire Output"
let UID = "com.rascaltwo.squire.multiout"

func devices() -> [AudioDeviceID] {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDevices,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size)
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids)
    return ids
}

func string(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String {
    var addr = AudioObjectPropertyAddress(
        mSelector: selector,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
    var size = UInt32(MemoryLayout<CFString?>.size)
    var out: CFString? = nil
    let err = withUnsafeMutablePointer(to: &out) {
        AudioObjectGetPropertyData(id, &addr, 0, nil, &size, $0)
    }
    return err == noErr ? (out as String? ?? "") : ""
}

func outputChannels(_ id: AudioDeviceID) -> Int {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyStreamConfiguration,
        mScope: kAudioObjectPropertyScopeOutput,
        mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr, size > 0 else { return 0 }
    let buf = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: 16)
    defer { buf.deallocate() }
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, buf) == noErr else { return 0 }
    let list = buf.assumingMemoryBound(to: AudioBufferList.self)
    return UnsafeMutableAudioBufferListPointer(list).reduce(0) { $0 + Int($1.mNumberChannels) }
}

/// name -> (uid, id), outputs only.
var outs: [String: (String, AudioDeviceID)] = [:]
for id in devices() where outputChannels(id) > 0 {
    outs[string(id, kAudioObjectPropertyName)] = (string(id, kAudioDevicePropertyDeviceUID), id)
}

func existing() -> AudioDeviceID? {
    for id in devices() where string(id, kAudioDevicePropertyDeviceUID) == UID { return id }
    return nil
}

func setDefaultOutput(_ id: AudioDeviceID) {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultOutputDevice,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
    var dev = id
    AudioObjectSetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil,
                               UInt32(MemoryLayout<AudioDeviceID>.size), &dev)
}

func defaultOutput() -> AudioDeviceID {
    var addr = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultOutputDevice,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
    var id = AudioDeviceID(0)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &id)
    return id
}

func device(uid: String) -> AudioDeviceID? {
    devices().first { string($0, kAudioDevicePropertyDeviceUID) == uid }
}

/// Where to remember what the user was listening to before we took over.
/// Not beside this script: the skill folder is a link into a git checkout.
let stateDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".agents/state/squire")
let statePath = stateDir.appendingPathComponent("prev-output.txt")

let args = CommandLine.arguments

if args.contains("--status") {
    let cur = defaultOutput()
    print("output now: \(string(cur, kAudioObjectPropertyName))")
    print("device exists: \(existing() != nil)")
    if let prev = try? String(contentsOf: statePath, encoding: .utf8) {
        let uid = prev.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = device(uid: uid).map { string($0, kAudioObjectPropertyName) } ?? "(gone)"
        print("would restore to: \(name)")
    }
    exit(0)
}

if args.contains("--remove") {
    // Restore *before* destroying, so there is never a moment where the system
    // default points at a device that no longer exists.
    if let prev = try? String(contentsOf: statePath, encoding: .utf8),
       let id = device(uid: prev.trimmingCharacters(in: .whitespacesAndNewlines)) {
        setDefaultOutput(id)
        print("output -> \(string(id, kAudioObjectPropertyName))")
    } else if let speakers = outs.first(where: { $0.key.contains("Speakers") })?.value.1 {
        setDefaultOutput(speakers)   // no memory of the original; anything real beats a dead device
        print("output -> built-in speakers (no saved original)")
    }
    try? FileManager.default.removeItem(at: statePath)
    if let id = existing() { AudioHardwareDestroyAggregateDevice(id) }
    exit(0)
}

guard let blackhole = outs.first(where: { $0.key.contains("BlackHole") })?.value.0 else {
    FileHandle.standardError.write("no BlackHole output found — is it installed?\n".data(using: .utf8)!)
    exit(1)
}

// Build around whatever is playing sound right now, not around a guess.
let current = defaultOutput()
let currentUID = string(current, kAudioDevicePropertyDeviceUID)
let currentName = string(current, kAudioObjectPropertyName)

// Already running: rebuilding around ourselves would nest the device inside
// itself, and we would lose all memory of the real output.
if currentUID == UID {
    print("already active (output is \(NAME))")
    exit(0)
}
if currentUID == blackhole {
    FileHandle.standardError.write(
        "output is BlackHole itself — you would hear nothing. Pick a real output first.\n"
            .data(using: .utf8)!)
    exit(1)
}

// Rebuilt every time: the answer changes when earbuds connect or a dock is
// unplugged, and a stale member would send the meeting to the wrong speaker.
if let old = existing() { AudioHardwareDestroyAggregateDevice(old) }

var deviceID = AudioDeviceID(0)
let desc: [String: Any] = [
    kAudioAggregateDeviceNameKey as String: NAME,
    kAudioAggregateDeviceUIDKey as String: UID,
    // The real output is the master: the aggregate takes its clock from the
    // master sub-device, and BlackHole is virtual with no clock of its own.
    kAudioAggregateDeviceMainSubDeviceKey as String: currentUID,
    kAudioAggregateDeviceIsStackedKey as String: 1,  // stacked == Multi-Output
    kAudioAggregateDeviceSubDeviceListKey as String: [
        [kAudioSubDeviceUIDKey as String: currentUID,
         kAudioSubDeviceDriftCompensationKey as String: 0],
        // BlackHole drifts against real hardware -- especially Bluetooth, which
        // has its own clock domain. Without compensation the capture desyncs.
        [kAudioSubDeviceUIDKey as String: blackhole,
         kAudioSubDeviceDriftCompensationKey as String: 1],
    ],
]
let err = AudioHardwareCreateAggregateDevice(desc as CFDictionary, &deviceID)
guard err == noErr else {
    FileHandle.standardError.write("create failed: \(err)\n".data(using: .utf8)!)
    exit(1)
}
print("built \(NAME) around \(currentName)")

if args.contains("--use") {
    try? FileManager.default.createDirectory(at: stateDir, withIntermediateDirectories: true)
    try? currentUID.write(to: statePath, atomically: true, encoding: .utf8)
    setDefaultOutput(deviceID)
    print("output -> \(NAME) (restores to \(currentName))")
}
