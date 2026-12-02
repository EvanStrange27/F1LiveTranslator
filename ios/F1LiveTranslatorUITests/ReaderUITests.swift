import XCTest
import UIKit

final class ReaderUITests: XCTestCase {
    private var app: XCUIApplication!
    override func setUpWithError() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app = XCUIApplication()
        app.launchArguments = ["--ui-testing", "--reset-ui-test", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
    }
    private func openRace() {
        let race = app.buttons["race-1000000001"]
        XCTAssertTrue(race.waitForExistence(timeout: 30)); race.tap()
        let beginning = app.buttons["readFromBeginning"]
        XCTAssertTrue(app.navigationBars["多个视频进度"].waitForExistence(timeout: 10))
        for _ in 0..<4 {
            if beginning.exists && beginning.isHittable { break }
            app.collectionViews.firstMatch.swipeUp()
        }
        tapWhenReady(beginning)
        XCTAssertTrue(app.scrollViews["transcriptScroll"].waitForExistence(timeout: 10))
    }
    func testReaderSearchFlagLanguageAndRotation() throws {
        openRace()
        app.buttons["searchWithinRace"].tap()
        let search = app.searchFields["查找本场中英文记录"]
        XCTAssertTrue(search.waitForExistence(timeout: 5)); search.tap(); search.typeText("Box")
        let result = app.buttons.containing(.staticText, identifier: "Box, box.").firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 5)); result.tap()
        XCTAssertTrue(app.scrollViews["transcriptScroll"].waitForExistence(timeout: 5))
        tapWhenReady(app.buttons["savedFlags"])
        let flag = app.buttons["flag-kept-flag"]
        XCTAssertTrue(flag.waitForExistence(timeout: 5)); flag.tap()
        openReadingOptions()
        let chinese = app.buttons["中文"]
        XCTAssertTrue(chinese.waitForExistence(timeout: 5)); chinese.tap()
        rotate(.landscapeLeft)
        XCTAssertTrue(app.scrollViews["transcriptScroll"].waitForExistence(timeout: 10))
        attachScreenshot("reader-landscape")
        rotate(.portrait)
        attachScreenshot("reader-portrait")
    }
    func testLocalPositionSurvivesRestartAndLocalReset() throws {
        openRace()
        app.buttons["savedFlags"].tap()
        app.buttons["flag-kept-flag"].tap()
        app.terminate()
        app.launchArguments = ["--ui-testing", "-AppleLanguages", "(zh-Hans)"]
        app.launch()
        let race = app.buttons["race-1000000001"]
        XCTAssertTrue(race.waitForExistence(timeout: 30)); race.tap()
        XCTAssertTrue(app.scrollViews["transcriptScroll"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["readFromBeginning"].exists)
        openReadingOptions()
        app.buttons["readingSettings"].tap()
        let reset = app.buttons["resetLocalData"]
        XCTAssertTrue(reset.waitForExistence(timeout: 5))
        if !reset.isHittable { app.swipeUp() }
        reset.tap(); app.buttons["清除并忘记记录目录"].tap()
        XCTAssertTrue(app.buttons["chooseArchiveFolder"].waitForExistence(timeout: 10))
        // Closing the real system picker must leave first setup usable again.
        for _ in 0..<2 {
            app.buttons["chooseArchiveFolder"].tap()
            let cancel = app.buttons["取消"].firstMatch
            XCTAssertTrue(cancel.waitForExistence(timeout: 10)); cancel.tap()
            XCTAssertTrue(app.buttons["chooseArchiveFolder"].waitForExistence(timeout: 10))
        }
    }
    func testAccessibilityTextSize() throws {
        app.terminate()
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        app.launch()
        openRace()
        let caption = app.staticTexts["caption-legacy-cue"]
        XCTAssertTrue(caption.waitForExistence(timeout: 10))
        XCTAssertGreaterThan(caption.frame.height, 160, "The accessibility text-size setting must actually take effect")
        openReadingOptions()
        app.buttons["英文"].tap()
        tapWhenReady(app.buttons["searchWithinRace"])
        app.buttons["完成"].tap()
        attachScreenshot("reader-accessibility-text")
    }
    func testGlobalSearchOverridesProgressAndRefreshKeepsPosition() throws {
        let search = app.searchFields["搜索比赛、英文或中文"]
        XCTAssertTrue(search.waitForExistence(timeout: 30))
        search.tap(); search.typeText("BOX")
        let result = app.buttons.containing(.staticText, identifier: "Box, box.").firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 5)); result.tap()
        let scroll = app.scrollViews["transcriptScroll"]
        XCTAssertTrue(scroll.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["readFromBeginning"].exists)
        let caption = app.staticTexts["caption-legacy-cue"]
        XCTAssertTrue(caption.isHittable)
        let before = caption.frame.minY
        openReadingOptions(); app.buttons["检查更新"].tap()
        tapWhenReady(app.buttons["savedFlags"])
        app.buttons["完成"].tap()
        XCTAssertEqual(caption.frame.minY, before, accuracy: 2, "Refreshing must retain the paragraph anchor")
        attachScreenshot("reader-bilingual")
    }
    private func openReadingOptions() {
        let options = app.buttons["readingOptions"]
        if !options.exists || !options.isHittable {
            let overflow = app.buttons["更多"]
            if overflow.exists { tapWhenReady(overflow) }
        }
        tapWhenReady(options)
    }
    private func rotate(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let landscape = orientation.isLandscape
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let frame = self.app.frame
            return landscape ? frame.width > frame.height : frame.height > frame.width
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: 10), .completed)
        // Capture after UIKit has finished the rotation animation, not a transition frame.
        let settled = self.expectation(description: "Rotation settled")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { settled.fulfill() }
        wait(for: [settled], timeout: 3)
    }
    private func attachScreenshot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways
        add(attachment)
    }
    private func tapWhenReady(_ element: XCUIElement) {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND hittable == true"), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: 10), .completed)
        element.tap()
    }
}
