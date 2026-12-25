import AppKit
import SwiftUI

// MARK: - Swiggy (Integrations › Swiggy): sign in so bots with the Swiggy skill can order through Swiggy's own tools

struct SwiggySettings: View {
    @Environment(\.theme) private var t
    @EnvironmentObject private var root: RootModel
    @State private var status = "off"
    @State private var busy = false
    @State private var note: String?

    var body: some View {
        SettingsSection("Swiggy", "Lets skills with the Swiggy tool order food on Swiggy, groceries on Instamart and book tables on Dineout. Every order and booking waits for your OK, even with Auto mode on.") {
            HStack(spacing: 8) {
                Button(busy ? "Opening…" : status == "off" ? "Connect Swiggy" : "Connect again") { connect() }
                    .buttonStyle(PrimaryButton(height: 36)).disabled(busy)
                if status != "off" {
                    Button("Disconnect") { disconnect() }.buttonStyle(SecondaryButton(height: 36)).disabled(busy)
                }
            }
            Text(note ?? (status == "connected" ? "Connected." : status == "attention" ? "Swiggy signed Gork out. Connect again." : "You sign in on Swiggy's page with your phone number and an OTP. Gork never sees the OTP."))
                .font(.ui(size: TextSize.meta)).foregroundStyle(status == "attention" ? Theme.attention : t.muted).textSelection(.enabled)
        }
        .task(id: root.googleTick) { await load() }
    }

    private func load() async {
        let items: [Integration] = (try? await API.get("api/integrations")) ?? []
        status = items.first { $0.id == "swiggy" }?.status ?? "off"
    }

    private func connect() {
        busy = true
        Task {
            defer { busy = false }
            do {
                // Swiggy only sends the sign-in back to localhost; gorkd may be on another machine, so catch it here.
                let relay = try SignInRelay(name: "swiggy", host: "localhost")
                let r: [String: String] = try await API.send("POST", "api/swiggy/connect", body: ["redirect": relay.redirect])
                if let s = r["url"], let url = URL(string: s) { relay.start(); NSWorkspace.shared.open(url) } else { relay.stop() }
                note = nil
            } catch { note = error.localizedDescription }
        }
    }

    private func disconnect() {
        busy = true
        Task {
            defer { busy = false }
            do {
                let _: [String: Bool] = try await API.send("DELETE", "api/swiggy/connect")
                note = nil
                await load()
            } catch { note = error.localizedDescription }
        }
    }
}
