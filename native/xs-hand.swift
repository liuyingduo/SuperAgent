// 玄枢 · Sky 模式的「手」：通过 macOS 辅助功能接口读取界面结构、执行操作。
// 协议：标准输入每行一个 JSON 命令 {"id":1,"cmd":"snapshot",...}，标准输出每行一个 JSON 结果 {"id":1,"ok":true,"result":...}
import AppKit
import ApplicationServices
import AVFoundation
import Foundation
import PDFKit

setvbuf(stdout, nil, _IOLBF, 0)

// ───────── 工具函数 ─────────
func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
  var v: AnyObject?
  return AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success ? v : nil
}
func str(_ el: AXUIElement, _ name: String) -> String? {
  guard let v = attr(el, name) else { return nil }
  if let s = v as? String { return s.isEmpty ? nil : s }
  if let n = v as? NSNumber { return n.stringValue }
  return nil
}
func bool(_ el: AXUIElement, _ name: String) -> Bool? { (attr(el, name) as? NSNumber)?.boolValue }
func children(_ el: AXUIElement) -> [AXUIElement] { (attr(el, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
func frame(_ el: AXUIElement) -> CGRect? {
  guard let p = attr(el, kAXPositionAttribute), let s = attr(el, kAXSizeAttribute) else { return nil }
  var pt = CGPoint.zero, sz = CGSize.zero
  guard AXValueGetValue(p as! AXValue, .cgPoint, &pt), AXValueGetValue(s as! AXValue, .cgSize, &sz) else { return nil }
  return CGRect(origin: pt, size: sz)
}
func actions(_ el: AXUIElement) -> [String] {
  var a: CFArray?
  return AXUIElementCopyActionNames(el, &a) == .success ? ((a as? [String]) ?? []) : []
}
func clip(_ s: String?, _ n: Int) -> String? {
  guard var s = s?.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
  if s.count > n { s = String(s.prefix(n)) + "…" }
  return s
}

// ───────── 快照 ─────────
var registry: [Int: AXUIElement] = [:]
let interactive: Set<String> = [
  "AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton",
  "AXComboBox", "AXLink", "AXTab", "AXSlider", "AXSearchField", "AXDisclosureTriangle", "AXIncrementor",
  "AXCell", "AXRow", "AXMenuItem", "AXSegmentedControl", "AXSwitch", "AXToggle", "AXImage", "AXDockItem"
]
let containers: Set<String> = ["AXStaticText", "AXHeading"]

func label(_ el: AXUIElement, _ role: String) -> String? {
  if let t = str(el, kAXTitleAttribute) ?? str(el, kAXDescriptionAttribute) { return t }
  if role != "AXTextField" && role != "AXTextArea", let v = str(el, kAXValueAttribute) { return v }
  if let p = str(el, kAXPlaceholderValueAttribute) ?? str(el, kAXHelpAttribute) { return p }
  // 没有文字的按钮：取第一层子元素里的文字
  for c in children(el).prefix(4) {
    if let t = str(c, kAXTitleAttribute) ?? str(c, kAXValueAttribute) ?? str(c, kAXDescriptionAttribute) { return t }
  }
  return nil
}

func frontApp() -> NSRunningApplication? { NSWorkspace.shared.frontmostApplication }

func snapshot(_ maxItems: Int, _ includeText: Bool) -> [String: Any] {
  registry.removeAll()
  guard let app = frontApp() else { return ["error": "没有前台应用"] }
  let appEl = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(appEl, 0.6)
  // Chromium / Electron 应用需要显式打开辅助功能树
  AXUIElementSetAttributeValue(appEl, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  let win = (attr(appEl, kAXFocusedWindowAttribute) as! AXUIElement?) ?? (attr(appEl, kAXMainWindowAttribute) as! AXUIElement?)
    ?? ((attr(appEl, kAXWindowsAttribute) as? [AXUIElement])?.first)
  var items: [[String: Any]] = []
  var visited = 0
  var nextId = 1
  let screen = NSScreen.screens.reduce(CGRect.null) { $0.union($1.frame) }
  func walk(_ el: AXUIElement, _ depth: Int) {
    if items.count >= maxItems || visited > 4000 || depth > 60 { return }
    visited += 1
    let role = str(el, kAXRoleAttribute) ?? ""
    let isInter = interactive.contains(role)
    let isText = includeText && containers.contains(role)
    if isInter || isText, let f = frame(el), f.width > 1, f.height > 1, f.intersects(screen) {
      let lab = clip(label(el, role), 60)
      // 没有任何文字的图片和单元格意义不大，跳过
      if !(lab == nil && (role == "AXImage" || role == "AXCell" || role == "AXRow" || isText)) {
        let id = nextId
        nextId += 1
        registry[id] = el
        var it: [String: Any] = ["id": id, "role": role, "x": Int(f.midX), "y": Int(f.midY), "w": Int(f.width), "h": Int(f.height)]
        if let lab = lab { it["label"] = lab }
        if role == "AXTextField" || role == "AXTextArea" || role == "AXSearchField" || role == "AXComboBox" {
          if let v = clip(str(el, kAXValueAttribute), 80) { it["value"] = v }
        }
        if bool(el, kAXEnabledAttribute) == false { it["disabled"] = true }
        if bool(el, kAXFocusedAttribute) == true { it["focused"] = true }
        if bool(el, kAXSelectedAttribute) == true { it["selected"] = true }
        if let v = attr(el, kAXValueAttribute) as? NSNumber, role == "AXCheckBox" || role == "AXSwitch" || role == "AXRadioButton" {
          it["checked"] = v.boolValue
        }
        items.append(it)
      }
    }
    // 单元格 / 行里的内容通常就是它的文字，没必要再深入
    if role == "AXStaticText" { return }
    for c in children(el) { walk(c, depth + 1) }
  }
  if let w = win { walk(w, 0) }
  // 系统级弹窗（如保存对话框）有时在 sheet 里
  if let sheets = (win.flatMap { attr($0, "AXSheets") as? [AXUIElement] }) { for s in sheets { walk(s, 0) } }
  var out: [String: Any] = ["app": app.localizedName ?? "", "bundle": app.bundleIdentifier ?? "", "pid": app.processIdentifier, "items": items]
  if let w = win {
    out["window"] = str(w, kAXTitleAttribute) ?? ""
    if let f = frame(w) { out["frame"] = [Int(f.minX), Int(f.minY), Int(f.width), Int(f.height)] }
  }
  if items.count >= maxItems { out["truncated"] = true }
  return out
}

// ───────── 菜单 ─────────
func menuPath(_ path: [String]) -> String {
  guard let app = frontApp() else { return "没有前台应用" }
  let appEl = AXUIElementCreateApplication(app.processIdentifier)
  guard let bar = attr(appEl, kAXMenuBarAttribute) as! AXUIElement? else { return "该应用没有菜单栏" }
  var cur: AXUIElement = bar
  for (i, name) in path.enumerated() {
    var items = children(cur)
    // 菜单栏项下面还有一层 AXMenu
    if items.count == 1, str(items[0], kAXRoleAttribute) == "AXMenu" { items = children(items[0]) }
    let key = name.lowercased()
    guard let hit = items.first(where: { (str($0, kAXTitleAttribute) ?? "").lowercased() == key })
      ?? items.first(where: { (str($0, kAXTitleAttribute) ?? "").lowercased().contains(key) }) else {
      let names = items.compactMap { str($0, kAXTitleAttribute) }.prefix(40).joined(separator: "、")
      return "找不到菜单「\(name)」。可选：\(names)"
    }
    if i == path.count - 1 {
      return AXUIElementPerformAction(hit, kAXPressAction as CFString) == .success ? "ok" : "菜单无法点击"
    }
    cur = hit
  }
  return "ok"
}

// ───────── 键盘与鼠标 ─────────
let src = CGEventSource(stateID: .hidSystemState)
let keyCodes: [String: CGKeyCode] = [
  "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15,
  "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
  "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44,
  "n": 45, "m": 46, ".": 47, "`": 50,
  "enter": 36, "return": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "esc": 53, "escape": 53,
  "forwarddelete": 117, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
  "left": 123, "right": 124, "down": 125, "up": 126,
  "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111
]
func pressKey(_ combo: String) -> String {
  var flags: CGEventFlags = []
  var code: CGKeyCode?
  for raw in combo.lowercased().split(separator: "+").map({ $0.trimmingCharacters(in: .whitespaces) }) {
    switch raw {
    case "cmd", "command", "⌘": flags.insert(.maskCommand)
    case "shift", "⇧": flags.insert(.maskShift)
    case "alt", "option", "opt", "⌥": flags.insert(.maskAlternate)
    case "ctrl", "control", "⌃": flags.insert(.maskControl)
    case "fn": flags.insert(.maskSecondaryFn)
    default:
      guard let c = keyCodes[raw] else { return "不认识的按键：\(raw)" }
      code = c
    }
  }
  guard let k = code else { return "缺少主键" }
  let down = CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: true)
  let up = CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: false)
  down?.flags = flags
  up?.flags = flags
  down?.post(tap: .cghidEventTap)
  usleep(12000)
  up?.post(tap: .cghidEventTap)
  return "ok"
}
func typeText(_ text: String) {
  let units = Array(text.utf16)
  var i = 0
  while i < units.count {
    let chunk = Array(units[i..<min(i + 18, units.count)])
    let down = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true)
    let up = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false)
    chunk.withUnsafeBufferPointer { p in
      down?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: p.baseAddress)
      up?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: p.baseAddress)
    }
    down?.post(tap: .cghidEventTap)
    up?.post(tap: .cghidEventTap)
    usleep(8000)
    i += 18
  }
}
func click(_ x: Double, _ y: Double, double: Bool = false, right: Bool = false) {
  let p = CGPoint(x: x, y: y)
  let (dt, ut, btn): (CGEventType, CGEventType, CGMouseButton) = right ? (.rightMouseDown, .rightMouseUp, .right) : (.leftMouseDown, .leftMouseUp, .left)
  CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: btn)?.post(tap: .cghidEventTap)
  usleep(15000)
  for n in 1...(double ? 2 : 1) {
    let d = CGEvent(mouseEventSource: src, mouseType: dt, mouseCursorPosition: p, mouseButton: btn)
    let u = CGEvent(mouseEventSource: src, mouseType: ut, mouseCursorPosition: p, mouseButton: btn)
    d?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
    u?.setIntegerValueField(.mouseEventClickState, value: Int64(n))
    d?.post(tap: .cghidEventTap)
    usleep(20000)
    u?.post(tap: .cghidEventTap)
    usleep(30000)
  }
}
func scroll(_ dx: Int32, _ dy: Int32, at: CGPoint?) {
  if let p = at { CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap) }
  CGEvent(scrollWheelEvent2Source: src, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)?.post(tap: .cghidEventTap)
}

// ───────── 打开应用 ─────────
/// 应用的所有名字：文件名、英文名、中文名（从 InfoPlist.loctable 或 zh-Hans.lproj 读取）
func appNames(_ path: String) -> [String] {
  var names = [String((path as NSString).lastPathComponent.dropLast(4))]
  let res = path + "/Contents/Resources/"
  if let info = NSDictionary(contentsOfFile: path + "/Contents/Info.plist") {
    for k in ["CFBundleDisplayName", "CFBundleName"] { if let v = info[k] as? String { names.append(v) } }
  }
  if let table = NSDictionary(contentsOfFile: res + "InfoPlist.loctable") {
    for lang in ["zh_CN", "zh-Hans", "zh_Hans", "zh"] {
      if let d = table[lang] as? NSDictionary {
        for k in ["CFBundleDisplayName", "CFBundleName"] { if let v = d[k] as? String { names.append(v) } }
      }
    }
  }
  for lp in ["zh-Hans.lproj", "zh_CN.lproj", "zh.lproj"] {
    if let d = NSDictionary(contentsOfFile: res + lp + "/InfoPlist.strings") {
      for k in ["CFBundleDisplayName", "CFBundleName"] { if let v = d[k] as? String { names.append(v) } }
    }
  }
  return names.map { $0.lowercased() }
}

var appIndex: [(URL, [String])]?
func findApp(_ name: String) -> URL? {
  let key = name.lowercased().replacingOccurrences(of: ".app", with: "").trimmingCharacters(in: .whitespaces)
  if appIndex == nil {
    var idx: [(URL, [String])] = []
    let fm = FileManager.default
    let dirs = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", NSHomeDirectory() + "/Applications", "/System/Library/CoreServices"]
    for d in dirs {
      for f in (try? fm.contentsOfDirectory(atPath: d)) ?? [] where f.hasSuffix(".app") {
        let path = d + "/" + f
        idx.append((URL(fileURLWithPath: path), appNames(path)))
      }
    }
    appIndex = idx
  }
  let idx = appIndex ?? []
  // 先完全相同，再前缀，最后包含；同一档里名字越短越优先（「微信」先于「企业微信」）
  if let hit = idx.first(where: { $0.1.contains(key) }) { return hit.0 }
  let pre = idx.filter { $0.1.contains { $0.hasPrefix(key) } }.min { ($0.1.map(\.count).min() ?? 99) < ($1.1.map(\.count).min() ?? 99) }
  if let hit = pre { return hit.0 }
  let sub = idx.filter { $0.1.contains { $0.contains(key) } }.min { ($0.1.map(\.count).min() ?? 99) < ($1.1.map(\.count).min() ?? 99) }
  return sub?.0
}
func openApp(_ name: String) -> String {
  guard let url = findApp(name) else { return "没找到应用「\(name)」" }
  let sem = DispatchSemaphore(value: 0)
  var err: String?
  let cfg = NSWorkspace.OpenConfiguration()
  cfg.activates = true
  NSWorkspace.shared.openApplication(at: url, configuration: cfg) { _, e in err = e?.localizedDescription; sem.signal() }
  _ = sem.wait(timeout: .now() + 8)
  return err.map { "打开失败：\($0)" } ?? "ok:" + FileManager.default.displayName(atPath: url.path)
}

// ───────── 命令分发 ─────────
func element(_ cmd: [String: Any]) -> AXUIElement? {
  guard let id = cmd["target"] as? Int else { return nil }
  return registry[id]
}
func handle(_ cmd: [String: Any]) -> Any {
  switch cmd["cmd"] as? String ?? "" {
  case "trusted":
    let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: (cmd["prompt"] as? Bool) ?? false] as CFDictionary
    return AXIsProcessTrustedWithOptions(opts)
  case "screen":
    // 主屏刘海的精确尺寸（macOS 12+）：屏宽减去左右两块可用区域
    guard let sc = NSScreen.screens.first else { return ["error": "没有屏幕"] }
    var notch: [String: Any] = ["width": 0, "height": 0]
    if #available(macOS 12.0, *), sc.safeAreaInsets.top > 0, let l = sc.auxiliaryTopLeftArea, let r = sc.auxiliaryTopRightArea {
      notch = ["width": Int(sc.frame.width - l.width - r.width), "height": Int(sc.safeAreaInsets.top)]
    }
    return ["w": Int(sc.frame.width), "h": Int(sc.frame.height), "menubar": Int(sc.frame.maxY - sc.visibleFrame.maxY), "notch": notch]
  case "pdftext":
    // 提取 PDF 文字（消息渠道收到的文件）
    guard let p = cmd["path"] as? String, let doc = PDFDocument(url: URL(fileURLWithPath: p)) else { return ["error": "无法打开 PDF"] }
    let limit = (cmd["max"] as? Int) ?? 200000
    var out = ""
    for i in 0..<doc.pageCount {
      if let t = doc.page(at: i)?.string { out += t + "\n" }
      if out.count > limit { break }
    }
    return ["text": String(out.prefix(limit)), "pages": doc.pageCount]
  case "screenaccess":
    // 录屏授权：CGRequestScreenCaptureAccess 会把玄枢登记进「录屏与系统录音」列表并弹出系统提示
    let pre = CGPreflightScreenCaptureAccess()
    var asked = false
    if (cmd["request"] as? Bool) == true && !pre { asked = CGRequestScreenCaptureAccess() }
    return ["granted": pre || asked]
  case "pdfrender":
    // 把 PDF 页面渲染成 JPEG：扫描件没有文字层时交给视觉模型识别
    guard let p = cmd["path"] as? String, let out = cmd["out"] as? String, let doc = PDFDocument(url: URL(fileURLWithPath: p)) else { return ["error": "无法打开 PDF"] }
    let maxPages = (cmd["pages"] as? Int) ?? 6
    let width = CGFloat((cmd["width"] as? Int) ?? 1400)
    try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    var files: [String] = []
    for i in 0..<min(doc.pageCount, maxPages) {
      guard let page = doc.page(at: i) else { continue }
      let box = page.bounds(for: .mediaBox)
      let rotated = page.rotation % 180 != 0
      let w = rotated ? box.height : box.width
      let h = rotated ? box.width : box.height
      let scale = width / max(w, 1)
      let img = page.thumbnail(of: NSSize(width: w * scale, height: h * scale), for: .mediaBox)
      if let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
         let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.82]) {
        let f = (out as NSString).appendingPathComponent("page-\(i + 1).jpg")
        if (try? jpg.write(to: URL(fileURLWithPath: f))) != nil { files.append(f) }
      }
    }
    return ["files": files, "pages": doc.pageCount]
  case "videoframes":
    // 按时间均匀抽帧
    guard let p = cmd["path"] as? String, let out = cmd["out"] as? String else { return ["error": "缺少参数"] }
    let asset = AVURLAsset(url: URL(fileURLWithPath: p))
    let dur = CMTimeGetSeconds(asset.duration)
    guard dur.isFinite, dur > 0 else { return ["error": "无法读取视频"] }
    let n = max(1, min((cmd["count"] as? Int) ?? 6, 12))
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    let side = (cmd["max"] as? Int) ?? 768
    gen.maximumSize = CGSize(width: side, height: side)
    let tol = CMTime(seconds: min(1.0, dur / Double(n * 4)), preferredTimescale: 600)
    gen.requestedTimeToleranceBefore = tol
    gen.requestedTimeToleranceAfter = tol
    try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    var files: [String] = []
    var times: [Double] = []
    for i in 0..<n {
      let t = dur * (Double(i) + 0.5) / Double(n)
      guard let cg = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) else { continue }
      let rep = NSBitmapImageRep(cgImage: cg)
      if let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8]) {
        let f = (out as NSString).appendingPathComponent("frame-\(i + 1).jpg")
        if (try? jpg.write(to: URL(fileURLWithPath: f))) != nil {
          files.append(f)
          times.append((t * 10).rounded() / 10)
        }
      }
    }
    let audio = !asset.tracks(withMediaType: .audio).isEmpty
    return ["files": files, "times": times, "duration": dur, "audio": audio]
  case "findApp":
    return ["path": findApp(cmd["app"] as? String ?? "")?.path ?? ""]
  case "frontmost":
    return ["app": frontApp()?.localizedName ?? "", "bundle": frontApp()?.bundleIdentifier ?? ""]
  case "snapshot":
    return snapshot((cmd["max"] as? Int) ?? 160, (cmd["text"] as? Bool) ?? true)
  case "press":
    guard let el = element(cmd) else { return ["error": "元素编号已失效，请重新查看屏幕"] }
    let role = str(el, kAXRoleAttribute) ?? ""
    let f = frame(el)
    if role == "AXTextField" || role == "AXTextArea" || role == "AXSearchField" {
      AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
      if let f = f { click(Double(f.midX), Double(f.midY)) }
      return ["ok": true, "via": "focus", "x": Int(f?.midX ?? 0), "y": Int(f?.midY ?? 0)]
    }
    if (cmd["double"] as? Bool) == true || (cmd["right"] as? Bool) == true, let f = f {
      click(Double(f.midX), Double(f.midY), double: (cmd["double"] as? Bool) == true, right: (cmd["right"] as? Bool) == true)
      return ["ok": true, "via": "mouse", "x": Int(f.midX), "y": Int(f.midY)]
    }
    let acts = actions(el)
    if acts.contains(kAXPressAction as String), AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
      return ["ok": true, "via": "ax", "x": Int(f?.midX ?? 0), "y": Int(f?.midY ?? 0)]
    }
    if role == "AXRow" || role == "AXCell" {
      AXUIElementSetAttributeValue(el, kAXSelectedAttribute as CFString, kCFBooleanTrue)
    }
    guard let fr = f else { return ["error": "元素没有位置，无法点击"] }
    click(Double(fr.midX), Double(fr.midY))
    return ["ok": true, "via": "mouse", "x": Int(fr.midX), "y": Int(fr.midY)]
  case "setValue":
    guard let el = element(cmd), let text = cmd["text"] as? String else { return ["error": "元素编号已失效，请重新查看屏幕"] }
    AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    if AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, text as CFString) == .success, str(el, kAXValueAttribute) == text {
      return ["ok": true, "via": "ax"]
    }
    if let f = frame(el) { click(Double(f.midX), Double(f.midY)) }
    _ = pressKey("cmd+a")
    typeText(text)
    return ["ok": true, "via": "keyboard"]
  case "focus":
    guard let el = element(cmd) else { return ["error": "元素编号已失效"] }
    AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    return ["ok": true]
  case "type":
    typeText(cmd["text"] as? String ?? "")
    return ["ok": true]
  case "key":
    let r = pressKey(cmd["combo"] as? String ?? "")
    return r == "ok" ? ["ok": true] : ["error": r]
  case "click":
    click(cmd["x"] as? Double ?? 0, cmd["y"] as? Double ?? 0, double: (cmd["double"] as? Bool) == true, right: (cmd["right"] as? Bool) == true)
    return ["ok": true]
  case "scroll":
    var at: CGPoint?
    if let el = element(cmd), let f = frame(el) { at = CGPoint(x: f.midX, y: f.midY) }
    scroll(Int32(cmd["dx"] as? Int ?? 0), Int32(cmd["dy"] as? Int ?? 0), at: at)
    return ["ok": true]
  case "menu":
    let r = menuPath(cmd["path"] as? [String] ?? [])
    return r == "ok" ? ["ok": true] : ["error": r]
  case "open":
    if let u = cmd["url"] as? String, let url = URL(string: u) {
      return NSWorkspace.shared.open(url) ? ["ok": true] : ["error": "无法打开链接"]
    }
    let r = openApp(cmd["app"] as? String ?? "")
    if r.hasPrefix("ok") { let name: String = String(r.suffix(r.count - 3)); return ["ok": true, "app": name] }
    return ["error": r]
  default:
    return ["error": "未知命令"]
  }
}

func reply(_ id: Any, _ result: Any) {
  var obj: [String: Any] = ["id": id]
  if let d = result as? [String: Any], let e = d["error"] { obj["ok"] = false; obj["error"] = e } else { obj["ok"] = true; obj["result"] = result }
  if let data = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: data, encoding: .utf8) { print(s) }
}

DispatchQueue.global().async {
  while let line = readLine() {
    guard let data = line.data(using: .utf8), let cmd = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { continue }
    DispatchQueue.main.sync { reply(cmd["id"] ?? 0, handle(cmd)) }
  }
  exit(0)
}
dispatchMain()
