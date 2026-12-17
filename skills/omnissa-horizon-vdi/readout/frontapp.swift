// Prints the frontmost app's bundle id (NSWorkspace; no AppleScript).
import AppKit
print(NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "")
