// Prints the window id of the largest on-screen Omnissa Horizon window (for `screencapture -l`).
import CoreGraphics
import Foundation
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
var best: (Int, Double) = (0, 0)
for w in list {
  guard let owner = w[kCGWindowOwnerName as String] as? String, owner.contains("Horizon"),
        let id = w[kCGWindowNumber as String] as? Int,
        let b = w[kCGWindowBounds as String] as? [String: Double] else { continue }
  let area = (b["Width"] ?? 0) * (b["Height"] ?? 0)
  if area > best.1 { best = (id, area) }
}
if best.0 == 0 { FileHandle.standardError.write("no Horizon window\n".data(using: .utf8)!); exit(1) }
print(best.0)
