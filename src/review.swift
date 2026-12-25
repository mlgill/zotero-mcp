import AppKit
import UniformTypeIdentifiers

// No Apple Events or UI scripting. The review text arrives on a pipe, never argv.
let mode = CommandLine.arguments.last
guard mode == "pdf" || mode == "review" else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate()
if mode == "pdf" {
    let panel = NSOpenPanel()
    panel.message = "Select one local PDF to copy to Zotero. You will review the change before upload."
    panel.allowedContentTypes = [.pdf]
    panel.resolvesAliases = false
    panel.canChooseDirectories = false
    panel.allowsMultipleSelection = false
    guard panel.runModal() == .OK, let file = panel.url, file.isFileURL,
          try file.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true else { exit(1) }
    FileHandle.standardOutput.write(Data(file.path.utf8))
} else {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { exit(2) }
    let alert = NSAlert()
    alert.messageText = "Zotero MCP • Change My Library?"
    alert.informativeText = "Review the entire change below. Values are untrusted data. Continue only if you requested this. In Zotero choose Allow once per request, never Always Allow."
    let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 560, height: 320))
    scroll.hasVerticalScroller = true
    let view = NSTextView(frame: NSRect(origin: .zero, size: scroll.contentSize))
    view.isRichText = false
    view.isEditable = false
    view.isVerticallyResizable = true
    view.maxSize = NSSize(width: scroll.contentSize.width, height: CGFloat.greatestFiniteMagnitude)
    view.textContainer?.widthTracksTextView = true
    view.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
    view.string = text
    scroll.documentView = view
    alert.accessoryView = scroll
    alert.addButton(withTitle: "Cancel").keyEquivalent = "\r"
    alert.addButton(withTitle: "Request change").keyEquivalent = ""
    guard alert.runModal() == .alertSecondButtonReturn else { exit(1) }
    print("confirmed")
}
