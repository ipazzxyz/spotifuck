import AppKit

// Design in a 1024-point square with the origin at top left.
func hand(_ pixels: Int) {
    let ink = NSColor(srgbRed: 0.035, green: 0.039, blue: 0.037, alpha: 1)
    ink.setFill()
    ink.setStroke()

    // The top sound wave is also the silhouette of the knuckles.
    let shape = NSBezierPath()
    func point(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: x, y: y) }
    func line(_ x: CGFloat, _ y: CGFloat) { shape.line(to: point(x,y)) }
    func curve(_ x1: CGFloat, _ y1: CGFloat, _ x2: CGFloat, _ y2: CGFloat, _ x: CGFloat, _ y: CGFloat) {
        shape.curve(to: point(x,y), controlPoint1: point(x1,y1), controlPoint2: point(x2,y2))
    }
    let gap: CGFloat = pixels <= 16 ? 14 : pixels <= 32 ? 7 : 0
    shape.move(to: point(302,592))
    line(244,526)
    curve(224,491,267,461,296,485)
    line(328-gap,512)
    line(328-gap,439)
    curve(328-gap,379,418-gap,379,418-gap,439)
    line(418-gap,474)
    curve(418-gap,493+gap,445+gap,493+gap,445+gap,474)
    line(445+gap,275)
    curve(445+gap,207,549-gap,207,549-gap,275)
    line(549-gap,473)
    curve(549-gap,492+gap,576+gap,492+gap,576+gap,473)
    line(576+gap,439)
    curve(576+gap,383,660-gap,383,660-gap,439)
    line(660-gap,509)
    curve(660-gap,528+gap,687+gap,528+gap,687+gap,509)
    line(687+gap,489)
    curve(687+gap,435,767+gap,435,767+gap,489)
    line(767+gap,593)
    curve(767+gap,628,736,649,703,632)
    curve(594,573,459,559,353,603)
    curve(333,611,315,609,302,592)
    shape.close()
    shape.fill()

    func wave(_ start: NSPoint, _ control1: NSPoint, _ control2: NSPoint,
              _ end: NSPoint, _ width: CGFloat) {
        let arc = NSBezierPath()
        arc.move(to: start)
        arc.curve(to: end, controlPoint1: control1, controlPoint2: control2)
        arc.lineWidth = width
        arc.lineCapStyle = .round
        arc.stroke()
    }
    wave(point(350,678), point(452,636), point(589,647), point(695,707), 62)
    wave(point(388,761), point(472,729), point(577,740), point(656,788), 52)
}

func drawIcon(pixels: Int) -> Data {
    let n = CGFloat(pixels)
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    context.cgContext.translateBy(x: 0, y: n)
    context.cgContext.scaleBy(x: n/1024, y: -n/1024)
    let tile = NSBezierPath(roundedRect: NSRect(x: 50, y: 50, width: 924, height: 924),
                            xRadius: 211, yRadius: 211)
    NSGradient(starting: NSColor(white: 0.18, alpha: 1),
               ending: NSColor(white: 0.025, alpha: 1))!.draw(in: tile, angle: 90)
    if pixels <= 32 {
        context.cgContext.translateBy(x: -32, y: -32)
        context.cgContext.scaleBy(x: 1.0625, y: 1.0625)
    }
    let disc = NSBezierPath(ovalIn: NSRect(x: 140, y: 140, width: 744, height: 744))
    NSColor(srgbRed: 30/255, green: 215/255, blue: 96/255, alpha: 1).setFill()
    disc.fill()
    hand(pixels)
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let path = "target/Player.iconset/icon_\(size)x\(size)\(suffix).png"
        try drawIcon(pixels: size * scale).write(to: URL(fileURLWithPath: path))
    }
}
