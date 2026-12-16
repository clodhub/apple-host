import SwiftUI

@main
struct FontExampleApp: App {
    var body: some Scene {
        ApplicationShell(ShellConfiguration(displayName: "Font example", tint: .green, colourScheme: .light,
            background: Color(red: 240.0 / 255, green: 161.0 / 255, blue: 43.0 / 255))) {
            Text("Font example")
                .font(.custom("Inter-Regular", size: 20))
        }
    }
}
