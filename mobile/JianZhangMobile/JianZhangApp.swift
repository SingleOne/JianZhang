import BackgroundTasks
import OSLog
import SwiftUI
import UIKit

@main
struct JianZhangApp: App {
    @UIApplicationDelegateAdaptor(NotificationAppDelegate.self) private var notificationAppDelegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var store = PortfolioStore()
    @State private var activityRefreshScheduleTask: Task<Void, Never>?

    private static let refreshTaskID = (Bundle.main.bundleIdentifier ?? "io.singleone.jianzhang.mobile") + ".live-activity-refresh"
    private static let logger = Logger(subsystem: "io.singleone.jianzhang.mobile", category: "LiveActivity")

    var body: some Scene {
        WindowGroup {
            PortfolioView(store: store)
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .background else { return }
            Task { await scheduleActivityRefresh() }
        }
        .onChange(of: store.liveActivity.isRunning) { _, _ in
            Task { await scheduleActivityRefresh() }
        }
        .backgroundTask(.appRefresh(Self.refreshTaskID)) {
            await refreshActivity()
        }
    }

    private func scheduleActivityRefresh() async {
        let previous = activityRefreshScheduleTask
        let check = Task {
            await previous?.value
            await updateActivityRefreshSchedule()
        }
        activityRefreshScheduleTask = check
        await check.value
    }

    private func updateActivityRefreshSchedule() async {
        let scheduler = BGTaskScheduler.shared
        let pendingRequests = await scheduler.pendingTaskRequests()
        guard store.liveActivity.isRunning, UIApplication.shared.backgroundRefreshStatus == .available else {
            scheduler.cancel(taskRequestWithIdentifier: Self.refreshTaskID)
            return
        }
        guard !pendingRequests.contains(where: { $0.identifier == Self.refreshTaskID }) else {
            Self.logger.debug("Keeping the pending Live Activity refresh request")
            return
        }

        let request = BGAppRefreshTaskRequest(identifier: Self.refreshTaskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 3 * 60)
        do {
            try scheduler.submit(request)
        } catch {
            Self.logger.error("Could not schedule Live Activity refresh: \(error.localizedDescription)")
        }
    }

    private func refreshActivity() async {
        store.liveActivity.restore()
        await scheduleActivityRefresh()
        do {
            try await store.refreshLiveActivityInBackground()
        } catch is CancellationError {
            return
        } catch {
            Self.logger.error("Live Activity background refresh failed: \(error.localizedDescription)")
        }
    }
}
