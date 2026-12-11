// Sends one Ctrl chord (ctrl+v, ctrl+end) into Omnissa Horizon as real key codes; Horizon forwards key codes only.
// Usage: vdi-chord ctrl+v | ctrl+end
import AppKit
import CoreGraphics
let keys: [String: CGKeyCode] = ["v": 9, "end": 119]
guard let arg = CommandLine.arguments.dropFirst().first, arg.hasPrefix("ctrl+"), let code = keys[String(arg.dropFirst(5))] else {
    print("usage: vdi-chord ctrl+v | ctrl+end"); exit(2)
}
guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.hasPrefix("com.omnissa.horizon") == true else {
    print("REFUSED: Horizon is not frontmost"); exit(4)
}
let src = CGEventSource(stateID: .hidSystemState)
func post(_ c: CGKeyCode, _ down: Bool, _ ctrl: Bool) {
    let e = CGEvent(keyboardEventSource: src, virtualKey: c, keyDown: down)!
    if ctrl { e.flags = .maskControl }
    e.post(tap: .cghidEventTap)
    usleep(useconds_t(Int.random(in: 40...90) * 1000))
}
post(59, true, true); post(code, true, true); post(code, false, true); post(59, false, false)
