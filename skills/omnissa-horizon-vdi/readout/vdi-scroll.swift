// Scrolls the mouse wheel by N lines (negative = down) at the current pointer position, only when Horizon is frontmost.
// Usage: vdi-scroll <lines>
import AppKit
import CoreGraphics
guard let n = Int32(CommandLine.arguments.dropFirst().first ?? "") else { print("usage: vdi-scroll <lines>"); exit(2) }
guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.hasPrefix("com.omnissa.horizon") == true else { print("REFUSED: Horizon is not frontmost"); exit(4) }
let src = CGEventSource(stateID: .hidSystemState)
let step: Int32 = n < 0 ? -1 : 1
for _ in 0..<abs(n) {
    CGEvent(scrollWheelEvent2Source: src, units: .line, wheelCount: 1, wheel1: step, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
    usleep(useconds_t(Int.random(in: 120_000...200_000)))
}
print("scrolled \(n)")
