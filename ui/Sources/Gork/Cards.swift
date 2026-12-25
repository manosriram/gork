import LocalAuthentication
import SwiftUI

// MARK: - Payment cards (Integrations › Payment cards)
// gorkd seals the number, code and expiry (AES-256-GCM); the app only ever gets back the label, brand, last 4 and expiry.

struct PaymentCard: Codable, Identifiable { let id: Int; let label: String; let brand: String; let last4: String; let exp: String; let handle: String }

@MainActor
final class CardsModel: ObservableObject {
    @Published var cards: [PaymentCard] = []
    @Published var adding = false
    @Published var busy = false
    @Published var error: String?
    @Published var removing: PaymentCard?
    @Published var number = ""
    @Published var exp = ""
    @Published var cvc = ""
    @Published var name = ""
    @Published var label = ""

    var canSave: Bool { number.filter(\.isNumber).count >= 12 && exp.count >= 4 && cvc.count >= 3 }

    func load() async {
        do { cards = try await API.get("api/cards") } catch { self.error = error.localizedDescription }
    }

    func save() async {
        busy = true; error = nil
        defer { busy = false }
        do {
            let _: PaymentCard = try await API.send("POST", "api/cards", body: ["number": number, "exp": exp, "cvc": cvc, "name": name, "label": label])
            adding = false
            number = ""; exp = ""; cvc = ""; name = ""; label = ""
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func remove(_ c: PaymentCard) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/cards/\(c.id)")
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct CardSettings: View {
    @Environment(\.theme) private var t
    @StateObject private var m = CardsModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Cards").font(.ui(size: TextSize.subhead, weight: .semibold))
                    Text("Cards that skills with the Payments tool can pay with in the browser. Every payment asks you first, with Touch ID, even in Auto mode. Bots never see the number; it's stored encrypted and typed straight into the page.")
                        .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                }
                .textSelection(.enabled)
                Spacer(minLength: 16)
                if !m.adding {
                    Button { m.adding = true; m.error = nil } label: { Label("Add card", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 34))
                }
            }
            ForEach(m.cards) { c in
                HStack(spacing: 12) {
                    Image(systemName: "creditcard.fill")
                        .font(.ui(size: TextSize.label))
                        .frame(width: 32, height: 32)
                        .background(t.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: Radius.md))
                        .foregroundStyle(t.link)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("\(c.label.lowercased() == c.brand ? "" : "\(c.label) · ")\(c.brand.capitalized) ••\(c.last4)").font(.ui(size: TextSize.body, weight: .semibold))
                        Text("Expires \(c.exp) · Gork calls it \(c.handle)").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                    }
                    .textSelection(.enabled)
                    Spacer()
                    Button { m.removing = c } label: { Image(systemName: "trash") }
                        .buttonStyle(IconButton()).help("Remove \(c.label)")
                }
                .padding(10)
                .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
            }
            if m.cards.isEmpty && !m.adding {
                Text("No cards yet.").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
            if m.adding { form }
            if let e = m.error {
                Text(e).font(.ui(size: TextSize.meta)).foregroundStyle(t.attentionText).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
        .task { await m.load() }
        .confirm($m.removing, title: { "Remove \($0.label)?" }, message: { _ in "Gork won't be able to pay with it. Gork deletes its encrypted copy." }, action: "Remove") { c in
            Task { await m.remove(c) }
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                field("Card number") { FieldBox { TextField("", text: $m.number, prompt: Text("4242 4242 4242 4242").foregroundStyle(t.muted)) } }
                field("Expiry") { FieldBox { TextField("", text: $m.exp, prompt: Text("MM/YY").foregroundStyle(t.muted)) } }.frame(width: 90)
                field("Security code") { FieldBox { SecureField("", text: $m.cvc, prompt: Text("CVC").foregroundStyle(t.muted)) } }.frame(width: 110)
            }
            HStack(alignment: .top, spacing: 12) {
                field("Name on card (optional)") { FieldBox { TextField("", text: $m.name) } }
                field("Label (optional)") { FieldBox { TextField("", text: $m.label, prompt: Text("Personal").foregroundStyle(t.muted)) } }.frame(maxWidth: 200)
            }
            HStack(spacing: 8) {
                Button(m.busy ? "Saving…" : "Save card") { Task { await m.save() } }
                    .buttonStyle(PrimaryButton(height: 34))
                    .disabled(!m.canSave || m.busy)
                Button("Cancel") { m.adding = false; m.error = nil }
                    .buttonStyle(SecondaryButton(height: 34))
            }
        }
        .padding(14)
        .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
    }

    private func field<C: View>(_ label: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
            content()
        }
    }
}

/// Touch ID (or the Mac's password) before saying yes to a payment.
@MainActor
func confirmWithTouchID(_ reason: String) async -> Bool {
    let ctx = LAContext()
    var err: NSError?
    // No Touch ID and no password set: nothing to check, the click is the yes.
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else { return true }
    return (try? await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) ?? false
}
