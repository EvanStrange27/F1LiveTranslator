import AppKit
import ImageIO
import UniformTypeIdentifiers

let output = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "F1LiveTranslator/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
let size = 1024
let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
context.setFillColor(CGColor(red: 0.82, green: 0.08, blue: 0.12, alpha: 1))
context.fill(CGRect(x: 0, y: 0, width: size, height: size))
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
let title = NSAttributedString(string: "F1", attributes: [.font: NSFont.systemFont(ofSize: 410, weight: .black), .foregroundColor: NSColor.white, .kern: -18])
title.draw(at: CGPoint(x: (1024 - title.size().width) / 2 - 8, y: 316))
context.setFillColor(CGColor(gray: 1, alpha: 0.9))
context.fill(CGRect(x: 224, y: 254, width: 576, height: 24))
context.setFillColor(CGColor(gray: 1, alpha: 0.55))
context.fill(CGRect(x: 224, y: 200, width: 400, height: 24))
NSGraphicsContext.restoreGraphicsState()
let url = URL(fileURLWithPath: output)
try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(destination, context.makeImage()!, nil)
guard CGImageDestinationFinalize(destination) else { fatalError("Could not write icon") }
print("Generated AppIcon.png")
