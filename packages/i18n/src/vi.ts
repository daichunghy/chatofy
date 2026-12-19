import type { Messages } from './en.js';

/**
 * Vietnamese.
 *
 * Typed `Messages`, so a key added to `en.ts` and forgotten here is a compile error
 * rather than an English string surfacing on a Vietnamese page months later. That is
 * the whole reason the dictionary is an object literal and not a JSON file.
 *
 * ## The register
 *
 * `docs/design-guidelines.md` § Copy register governs **each locale independently**.
 * These strings are reviewed against the rule — name the wait, the outcome, or the
 * next step — not against how literally they render the English. English is the
 * reference for MEANING, not for structure: a natural Vietnamese rendering of a wait
 * description is exactly where the pipeline vocabulary the rule deleted creeps back
 * in, because "nhận dạng rồi dịch rồi đọc" reads perfectly well and says the wrong
 * kind of thing.
 *
 * How each string sounds, and the one word each concept takes ("điểm", "cuộc trò
 * chuyện", "bản chép lời", "Ngữ cảnh AI", "bảng thuật ngữ"…), is fixed in
 * `docs/copy-voice-and-terminology.md` (rules V1–V10). Write the Vietnamese sentence
 * first; the English is only there to check the meaning.
 *
 * The reviewer test generalises: someone who cannot restate the consequence FROM THE
 * VIETNAMESE ALONE has found a bad translation, not a stylistic quibble.
 *
 * ## Address
 *
 * The reader is **"bạn"**, everywhere. Not "quý khách", which is the register of a
 * bank and wrong for a tool used daily, and not pronoun-avoidance, which is harder to
 * keep consistent than it looks and drifts into passive constructions. Errors say what
 * happened, then close with the same "Bạn thử lại nhé." wherever retrying can help.
 *
 * ## Length
 *
 * Vietnamese runs longer than English — often 20–30% — and the places that bite are
 * buttons and the uppercase label rows. `Be_Vietnam_Pro` already loads the
 * `vietnamese` subset, so diacritics need no font work; what needs checking is that
 * nothing overflows at 320px in this locale, which is a criterion of its own.
 *
 * The two demo lines on the landing page are NOT translated in the usual sense. They
 * are a conversation between a Vietnamese speaker and an English one, so each side
 * keeps its own language in both locales — translating the English half into
 * Vietnamese would show a Vietnamese person being answered in Vietnamese, which is
 * not what the product does.
 */
export const vi: Messages = {
  // Navigation labels both apps use for the same destination.
  'common.nav.translate': 'Dịch',
  'common.nav.settings': 'Cài đặt',
  'common.nav.meetings': 'Cuộc họp',
  'common.theme.light': 'Sáng',
  'common.theme.dark': 'Tối',
  'common.theme.system': 'Theo hệ thống',
  'common.theme.label': 'Chế độ màu',
  'common.preferences.title': 'Tuỳ chọn của bạn',
  'common.preferences.syncNote': 'Đồng bộ trên mọi thiết bị của bạn',
  'common.preferences.saving': 'Đang lưu…',
  'common.preferences.saved': 'Đã lưu',
  'common.preferences.saveRetrying': 'Chưa lưu được, đang thử lại…',
  'common.preferences.saveRefused': 'Không lưu được thay đổi này',
  'common.preferences.reset': 'Đặt lại mặc định',
  'common.preferences.resetPending': 'Đang đặt lại…',
  'common.preferences.resetNote':
    'Giao diện, ngôn ngữ, giọng đọc, cách hiển thị và cài đặt cuộc họp sẽ về mặc định trên mọi thiết bị của bạn. Ngữ cảnh AI, bảng thuật ngữ và lịch sử vẫn giữ nguyên.',
  'common.preferences.resetFailed': 'Chưa đặt lại được. Bạn kiểm tra kết nối rồi thử lại nhé.',
  'common.preferences.resetDone': 'Đã đặt lại tuỳ chọn',
  'common.audio.echoCancellation': 'Khử vọng',
  'common.audio.noiseSuppression': 'Lọc tiếng ồn',
  'common.audio.autoGainControl': 'Tự chỉnh âm lượng micro',
  'common.audio.recommendation': 'Nên tắt khi đeo tai nghe. Dùng loa ngoài thì cứ để bật.',

  'common.language.vietnamese': 'Tiếng Việt',
  'common.language.english': 'English',
  'common.language.chinese': '中文',
  'common.language.label': 'Ngôn ngữ',

  // ---- common.languageName ----
  'common.languageName.vi': 'Tiếng Việt',
  'common.languageName.en': 'Tiếng Anh',
  'common.languageName.zh': 'Tiếng Trung',

  // ---- common.auth ----
  'common.auth.signOut': 'Đăng xuất',
  'common.auth.signIn': 'Đăng nhập',
  'common.auth.signingIn': 'Đang đăng nhập…',
  'common.auth.email': 'Email',
  'common.auth.password': 'Mật khẩu',

  // ---- common.conference ----
  'common.conference.create': 'Cuộc họp mới',
  'common.conference.yourName': 'Tên của bạn',
  'common.conference.yourNamePlaceholder': 'Tên mọi người sẽ thấy',
  'common.conference.sourceLanguage': 'Ngôn ngữ của bạn',
  'common.conference.leave': 'Rời họp',
  'common.conference.waiting': 'Đang chờ mọi người vào…',
  'common.conference.connecting': 'Đang kết nối…',
  'common.conference.you': 'Bạn',
  // The translated voice: what others hear this speaker's translation in.
  'common.conference.translatedVoice': 'Giọng đọc bản dịch',
  'common.conference.voiceFemale': 'Nữ',
  'common.conference.voiceMale': 'Nam',
  'common.conference.muteMic': 'Tắt micro',
  'common.conference.unmuteMic': 'Bật micro',
  'common.conference.disableCamera': 'Tắt camera',
  'common.conference.enableCamera': 'Bật camera',
  'common.conference.participants': 'Người tham gia',
  'common.conference.rosterTitle': 'Trong cuộc họp',
  'common.conference.hideRoster': 'Ẩn người tham gia',
  'common.conference.chatTitle': 'Tin nhắn',
  'common.conference.chatPlaceholder': 'Nhập tin nhắn…',
  'common.conference.chatSend': 'Gửi',
  'common.conference.chatEmpty': 'Chưa có tin nhắn nào.',
  'common.conference.permissionDenied': 'Chatofy cần dùng camera và micro của bạn.',
  'common.conference.permissionDeniedAudioOnly':
    'Không dùng được camera. Bạn vào họp chỉ với âm thanh.',
  'common.conference.disconnected': 'Mất kết nối.',
  'common.conference.disconnectedHint':
    'Bạn đã mất kết nối với cuộc họp. Quay về trang cuộc họp để vào lại.',
  'common.conference.backToLobby': 'Về trang cuộc họp',
  'common.conference.errorGeneric': 'Có lỗi xảy ra. Bạn thử lại nhé.',
  'common.conference.translationEnded':
    'Chatofy đã ngừng dịch lời bạn, giờ mọi người nghe giọng gốc của bạn. Vào lại cuộc họp để dịch tiếp.',
  'common.conference.translationEndedNoCredits':
    'Bạn đã hết điểm nên Chatofy ngừng dịch lời bạn. Giờ mọi người nghe giọng gốc của bạn.',
  'common.conference.translating': 'Đang dịch…',
  'common.conference.reconnecting': 'Đang kết nối lại ({attempt}/{cap})…',
  'common.conference.creating': 'Đang tạo…',
  'common.conference.roomNotFound': 'Không có cuộc họp này.',
  'common.conference.roomEnded': 'Cuộc họp này đã kết thúc.',
  'common.conference.endedTitle': 'Cuộc họp đã kết thúc',
  'common.conference.endedLoading': 'Đang tải cuộc họp…',
  'common.conference.endedNotFound': 'Không có cuộc họp này, hoặc bạn không có mặt trong đó.',
  'common.conference.endedLoadFailed': 'Chưa tải được cuộc họp này. Bạn thử lại sau nhé.',
  'common.conference.summaryDuration': 'Thời lượng',
  'common.conference.summaryLanguages': 'Ngôn ngữ',
  'common.conference.durationMinutes': '{minutes} phút',
  'common.conference.durationHours': '{hours} giờ {minutes} phút',
  'common.conference.durationUnknown': 'Không rõ',
  'common.conference.guest': 'Khách',
  'common.conference.chatRateLimited': 'Bạn gửi nhanh quá. Đợi vài giây nhé.',
  'common.conference.chatNotSent': 'Chưa gửi được tin nhắn. Bạn thử lại nhé.',

  // ---- common.realtime ----
  'common.realtime.unreachable':
    'Chưa kết nối được tới dịch vụ dịch. Bạn kiểm tra mạng rồi thử lại nhé.',
  'common.realtime.connectionLost':
    'Mất kết nối nên Chatofy ngừng dịch. Bạn bắt đầu lại để dịch tiếp nhé.',
  'common.realtime.startFailed': 'Chưa bắt đầu dịch được. Bạn thử lại nhé.',
  'common.realtime.turnFailed': 'Không dịch được đoạn vừa nói. Chatofy vẫn dịch tiếp phần sau.',
  'common.realtime.turnTooLong':
    'Đoạn vừa nói dài quá nên không dịch được. Bạn ngắt nghỉ giữa các câu nhé.',
  'common.realtime.noSpeech': 'Chưa nghe thấy gì để dịch. Bạn cứ nói khi sẵn sàng nhé.',
  'common.realtime.busy': 'Dịch vụ dịch đang bận. Bạn thử lại sau giây lát nhé.',
  'common.realtime.languageUnavailable':
    'Ngôn ngữ này hiện chưa dùng được. Bạn chọn ngôn ngữ khác nhé.',
  'common.realtime.generic': 'Chatofy gặp sự cố khi dịch. Bạn thử lại nhé.',

  // ---- common.auth ----
  'common.auth.linkExpired': 'Liên kết này đã hết hạn hoặc đã dùng rồi. Bạn xin liên kết mới nhé.',
  'common.auth.tooManyAttempts': 'Bạn thử nhiều lần quá. Đợi một phút rồi thử lại nhé.',
  'common.auth.signInAgain': 'Bạn đã bị đăng xuất. Đăng nhập lại để bắt đầu dịch nhé.',

  // ---- common.billing ----
  'common.billing.title': 'Điểm và gói',
  'common.billing.creditAmount': '{credits} điểm',
  'common.billing.creditAmountOne': '1 điểm',
  'common.billing.totalCredits': 'Điểm còn lại',
  'common.billing.planCredits': 'Điểm của gói',
  'common.billing.planResetsOn': 'Làm mới vào {date}',
  'common.billing.topupCredits': 'Điểm nạp thêm',
  'common.billing.topupNeverExpire': 'Không bao giờ hết hạn',
  'common.billing.currentPlan': 'Gói',
  'common.billing.planFree': 'Miễn phí',
  'common.billing.planPro': 'Pro',
  'common.billing.proSourcePolar': 'Thuê bao qua thẻ, tự gia hạn',
  'common.billing.proSourceSepay': 'Gói 30 ngày qua VietQR, hết hạn {date}',
  'common.billing.loadFailed': 'Chưa tải được số điểm của bạn. Bạn thử lại nhé.',
  'common.billing.startRefused': 'Bạn cần ít nhất 1 điểm để bắt đầu dịch.',
  'common.billing.exhausted':
    'Bạn đã hết điểm nên Chatofy ngừng dịch. Những gì đã nói vẫn có trong Lịch sử.',
  'common.billing.low': 'Còn khoảng {credits}. Bạn vẫn dịch được tới khi hết điểm.',
  'common.billing.lowUnknown': 'Điểm của bạn sắp hết. Bạn vẫn dịch được tới khi hết.',
  'common.billing.unavailable':
    'Chưa kiểm tra được số điểm của bạn nên chưa bắt đầu dịch. Bạn thử lại sau giây lát nhé.',
  'common.billing.checkoutClosed':
    'Chatofy chưa bán điểm cho mọi người. Đây là đồ án tốt nghiệp phi thương mại, chỉ chủ dự án mới mua được.',
  'common.billing.usageTitle': 'Biến động điểm',
  'common.billing.usageEmpty': 'Chưa dùng điểm nào.',
  'common.billing.usageLoadFailed': 'Chưa tải được biến động điểm. Bạn thử lại nhé.',
  'common.billing.usageKind.translate': 'Dịch',
  'common.billing.usageKind.minutes': 'Biên bản cuộc họp',
  'common.billing.usageKind.grant': 'Cộng điểm',
  'common.billing.usageKind.refund': 'Hoàn điểm',
  'common.billing.usageKind.expire': 'Hết hạn',
  'common.billing.usageKind.void': 'Đã huỷ',
  'common.billing.usageOpenConversation': 'Mở cuộc trò chuyện',

  // ---- common.minutes ----
  'common.minutes.title': 'Biên bản cuộc họp',
  'common.minutes.generate': 'Tạo biên bản',
  'common.minutes.regenerate': 'Tạo lại',
  'common.minutes.failed': 'Chưa tạo được biên bản. Bạn thử lại nhé.',
  'common.minutes.summary': 'Tóm tắt',
  'common.minutes.keyPoints': 'Ý chính',
  'common.minutes.decisions': 'Quyết định',
  'common.minutes.actionItems': 'Việc cần làm',
  'common.minutes.noActionItems': 'Không có việc cần làm.',
  'common.minutes.owner': 'Người phụ trách',
  'common.minutes.due': 'Hạn',
  'common.minutes.nothingSaid': 'Chưa ai nói gì trong cuộc họp này nên không có gì để tóm tắt.',

  'common.transcript': 'Bản chép lời',

  'web.chrome.skipToContent': 'Tới nội dung chính',
  'web.chrome.navTranslate': 'Dịch một chiều',
  'web.chrome.navTranslateTwoWay': 'Dịch hai chiều',
  'web.chrome.navHistory': 'Lịch sử',
  'web.chrome.navGlossary': 'Bảng thuật ngữ',
  'web.chrome.navAccount': 'Tài khoản',
  'web.chrome.toggleSidebar': 'Ẩn hoặc hiện thanh bên',
  'web.chrome.sidebarWidth': 'Độ rộng thanh bên',
  'web.chrome.navGroupTranslate': 'Dịch',
  'web.chrome.navGroupLibrary': 'Thư viện',
  'web.chrome.breadcrumb': 'Đường dẫn trang',
  'web.chrome.creditsLeft': 'Còn {amount}',
  'web.chrome.tabBar': 'Điều hướng chính',
  'web.chrome.tabHistory': 'Lịch sử',
  'web.chrome.tabMore': 'Thêm',
  'web.chrome.close': 'Đóng',
  'web.chrome.notifications': 'Thông báo',
  'web.chrome.dismiss': 'Đóng thông báo',
  'web.chrome.undo': 'Hoàn tác',
  'web.chrome.retry': 'Thử lại',
  'web.chrome.confirmTitle': '{action}?',
  'web.chrome.confirmTitleNamed': '{action} “{name}”?',
  'web.chrome.confirmIrreversible': 'Thao tác này không hoàn tác được.',
  'web.chrome.accountMenu': 'Tài khoản',
  'web.chrome.planAccountMenu': 'Tài khoản, gói {plan}',
  'web.chrome.planOpenBilling': 'Gói: {plan}. Mở Điểm và gói',
  'web.chrome.signedInAs': 'Đang đăng nhập bằng',
  'web.chrome.getStarted': 'Bắt đầu',
  'web.chrome.openApp': 'Mở Chatofy',

  'web.auth.name': 'Tên',
  'web.auth.newPassword': 'Mật khẩu mới',
  'web.auth.createAccount': 'Tạo tài khoản',
  'web.auth.createAccountHeading': 'Tạo tài khoản',
  'web.auth.creatingAccount': 'Đang tạo tài khoản…',
  'web.auth.haveAccountPrompt': 'Đã có tài khoản?',
  'web.auth.forgotPasswordShort': 'Quên mật khẩu?',
  'web.auth.forgotPasswordLink': 'Quên mật khẩu?',
  'web.auth.forgotPasswordBody':
    'Nhập email của tài khoản, chúng tôi sẽ gửi bạn liên kết đặt lại mật khẩu.',
  'web.auth.backToSignIn': 'Quay lại đăng nhập',
  'web.auth.resetPasswordHeading': 'Đặt lại mật khẩu',
  'web.auth.resetPasswordSubmit': 'Đặt lại mật khẩu',
  'web.auth.resetting': 'Đang đặt lại…',
  'web.auth.chooseNewPassword': 'Chọn mật khẩu mới.',
  'web.auth.verifyEmailHeading': 'Xác minh email',
  'web.auth.verifyEmailBody': 'Xác minh bên dưới để tạo xong tài khoản.',
  'web.auth.checkYourEmail':
    'Mở email chúng tôi vừa gửi và bấm liên kết trong đó để tạo xong tài khoản.',
  'web.auth.resetLinkSent':
    'Nếu email này có tài khoản, bạn sẽ sớm nhận được liên kết đặt lại mật khẩu.',
  'web.auth.passwordTooShort': 'Mật khẩu ngắn quá',
  'web.auth.createFailed': 'Chưa tạo được tài khoản. Bạn thử lại nhé.',
  'web.auth.resetFailed': 'Chưa đặt lại được mật khẩu. Bạn thử lại nhé.',
  'web.auth.sendResetFailed': 'Chưa gửi được liên kết đặt lại mật khẩu. Bạn thử lại nhé.',
  'web.auth.verifyFailed': 'Chưa xác minh được liên kết này. Bạn thử lại nhé.',
  'web.auth.serverUnreachable': 'Chưa kết nối được tới máy chủ. Bạn kiểm tra mạng rồi thử lại nhé.',
  'web.auth.tookTooLong': 'Mất nhiều thời gian quá. Bạn thử lại nhé.',
  'web.auth.unexpectedResponse': 'Có lỗi ở phía chúng tôi. Bạn thử lại nhé.',
  'web.auth.accountRequired':
    'Bạn cần có tài khoản để dịch. Chatofy lưu mọi cuộc trò chuyện và bản chép lời vào tài khoản của bạn.',
  'web.auth.showPassword': 'Hiện mật khẩu',
  'web.auth.hidePassword': 'Ẩn mật khẩu',
  'web.auth.passwordRequirement': 'Ít nhất {min} ký tự',
  'web.auth.panelTagline': 'Khác ngôn ngữ, vẫn hiểu nhau ngay.',
  'web.auth.panelBenefitLive':
    'Hiểu nhau ngay khi đang nói, bằng tiếng Việt, tiếng Anh và tiếng Trung.',
  'web.auth.panelBenefitTranscript': 'Cuộc trò chuyện nào cũng có bản chép lời để bạn đọc lại.',
  'web.auth.panelBenefitMeetings':
    'Họp video có dịch, và có phụ đề ngay trong cuộc gọi Meet, Zoom, Facebook.',
  'web.auth.orContinueWithEmail': 'hoặc dùng email',
  'web.auth.continueWithGoogle': 'Tiếp tục với Google',
  'web.auth.credentialsRejected': 'Email hoặc mật khẩu chưa đúng. Bạn thử lại nhé.',
  'web.auth.sendResetLink': 'Gửi liên kết đặt lại',
  'web.auth.sending': 'Đang gửi…',
  'web.auth.verifyEmailSubmit': 'Xác minh email',
  'web.auth.verifying': 'Đang xác minh…',
  'web.auth.resetLinkMissingCode':
    'Liên kết đặt lại mật khẩu này chưa đầy đủ. Bạn mở lại từ email nhé.',
  'web.auth.verifyLinkMissingCode': 'Liên kết xác minh này chưa đầy đủ. Bạn mở lại từ email nhé.',
  'web.auth.accountExists': 'Email này đã có tài khoản. Bạn đăng nhập nhé.',
  'web.auth.googleRefused':
    'Không đăng nhập được bằng tài khoản Google này. Nếu email này đã có mật khẩu, bạn đăng nhập bằng mật khẩu bên dưới nhé.',
  'web.auth.signInServerFault':
    'Hiện chưa đăng nhập được. Lỗi ở phía chúng tôi, không phải do email hay mật khẩu của bạn. Bạn thử lại sau giây lát nhé.',
  'web.auth.signInUnavailable':
    'Hiện chưa đăng nhập được. Lỗi ở phía chúng tôi, không phải do tài khoản của bạn. Bạn thử lại sau ít phút, hoặc đăng nhập bằng mật khẩu bên dưới.',
  'web.auth.noticeVerified': 'Tài khoản đã sẵn sàng. Đăng nhập bên dưới để bắt đầu nhé.',
  'web.auth.noticeReset': 'Đã đổi mật khẩu. Bạn đăng nhập bằng mật khẩu mới nhé.',

  'web.meta.home': 'Chatofy: dịch giọng nói tức thì cho trò chuyện và cuộc họp',
  'web.meta.homeDescription':
    'Chatofy dịch giọng nói tức thì giữa tiếng Việt, tiếng Anh và tiếng Trung: khi gặp mặt, trong cuộc họp video và ngay trong cuộc gọi Google Meet, Zoom, Facebook.',
  'web.meta.signIn': 'Đăng nhập · Chatofy',
  'web.meta.extensionConnect': 'Kết nối tiện ích · Chatofy',
  'web.meta.register': 'Tạo tài khoản · Chatofy',
  'web.meta.verifyEmail': 'Xác minh email · Chatofy',
  'web.meta.forgotPassword': 'Quên mật khẩu · Chatofy',
  'web.meta.resetPassword': 'Đặt lại mật khẩu · Chatofy',
  'web.meta.translate': 'Dịch một chiều · Chatofy',
  'web.meta.translateTwoWay': 'Dịch hai chiều · Chatofy',
  'web.meta.history': 'Lịch sử · Chatofy',
  'web.meta.pricing': 'Bảng giá · Chatofy',
  'web.meta.pricingDescription':
    'Gói của Chatofy: điểm miễn phí mỗi tháng, gói Pro và điểm nạp thêm không bao giờ hết hạn. Một điểm là một phút phụ đề đã dịch.',
  'web.meta.extension': 'Tiện ích trình duyệt · Chatofy',
  'web.meta.extensionDescription':
    'Dịch hai chiều ngay trong cuộc gọi Google Meet, Zoom và Facebook. Tải tiện ích Chatofy cho Google Chrome, cài trong ba bước.',

  'web.translate.startTranslating': 'Bắt đầu dịch',
  'web.translate.startConversation': 'Bắt đầu trò chuyện',
  'web.translate.end': 'Kết thúc',
  'web.translate.pause': 'Tạm dừng',
  'web.translate.resume': 'Tiếp tục',
  'web.translate.notListening': 'Chưa nghe',
  'web.translate.connecting': 'Đang kết nối…',
  'web.translate.reconnecting': 'Đang kết nối lại…',
  'web.translate.listening': 'Đang nghe, bạn cứ nói',
  'web.translate.hearingYou': 'Đang nghe bạn nói…',
  'web.translate.translating': 'Đang dịch…',
  'web.translate.speaking': 'Đang đọc',
  'web.translate.paused': 'Đã tạm dừng',
  'web.translate.finishing': 'Đang đọc nốt bản dịch cuối…',
  'web.translate.elapsedLabel': 'Thời gian từ lúc bắt đầu trò chuyện',
  'web.translate.transcriptEmpty':
    'Chưa có gì. Bắt đầu trò chuyện, lời của cả hai bên sẽ hiện ở đây.',
  'web.translate.panelSourceEmpty': 'Lời bạn nói sẽ hiện ở đây.',
  'web.translate.panelTargetEmpty': 'Bản dịch sẽ hiện ở đây.',
  'web.translate.speakTranslation': 'Đọc bản dịch',
  'web.translate.speakTranslationAria': 'Đọc bản dịch thành tiếng',
  'web.translate.speakOn': 'bật',
  'web.translate.speakOff': 'tắt',
  'web.translate.speakLocked': 'Chọn trước khi bắt đầu',
  'web.translate.voice': 'Giọng đọc',
  'web.translate.voiceFemale': 'Nữ',
  'web.translate.voiceMale': 'Nam',
  'web.translate.voiceAll': 'Tất cả',
  'web.translate.voiceGender': 'Giọng nam hoặc nữ',
  'web.translate.speed': 'Tốc độ',
  'web.translate.volume': 'Âm lượng',
  'web.translate.volumeAria': 'Âm lượng phát',
  'web.translate.paneSource': 'Lời gốc',
  'web.translate.paneTarget': 'Bản dịch',
  'web.translate.speakerLabels': 'Tên người nói',
  'web.translate.translationOnly': 'Chỉ hiện bản dịch',
  'web.translate.freeScroll': 'Cuộn tự do',
  'web.translate.displayMode': 'Kiểu hiển thị',
  'web.translate.displayModeSplit': 'Chia đôi',
  'web.translate.displayModeList': 'Danh sách',
  'web.translate.textSize': 'Cỡ chữ',
  'web.translate.paneLayout': 'Bố cục',
  'web.translate.paneLayoutRow': 'Ngang',
  'web.translate.paneLayoutColumn': 'Dọc',
  'web.translate.transcriptOrder': 'Thứ tự bản chép lời',
  'web.translate.transcriptOrderOldest': 'Cũ trước',
  'web.translate.transcriptOrderNewest': 'Mới nhất trước',
  'web.translate.displayGroupTranscript': 'Bản chép lời',
  'web.translate.displayGroupPresentation': 'Trình bày',
  'web.translate.voiceSettings': 'Cài đặt giọng đọc',
  'web.translate.voiceSettingsFor': 'Giọng đọc {language}',
  'web.translate.displaySettings': 'Cài đặt hiển thị',
  'web.translate.dockDisplay': 'Hiển thị',
  'web.translate.dockCaptions': 'Phụ đề',
  'web.translate.fullscreen': 'Toàn màn hình',
  'web.translate.fullscreenExit': 'Thoát toàn màn hình',
  'web.translate.pip': 'Hình trong hình',
  'web.translate.miniWindow': 'Cửa sổ nhỏ',
  'web.translate.captionWindowBlocked':
    'Trình duyệt đã chặn cửa sổ nhỏ. Bạn cho phép cửa sổ bật lên ở trang này rồi thử lại nhé.',
  'web.translate.captionWindowFailed': 'Chưa mở được hình trong hình. Bạn thử lại nhé.',
  'web.translate.captionWindowTitle': 'Phụ đề Chatofy',
  'web.translate.captionStage': 'Phụ đề',
  'web.translate.displayTabLayout': 'Sắp xếp',
  'web.translate.displayTabAppearance': 'Chữ và màu',
  'web.translate.displayTabStage': 'Phụ đề',
  'web.translate.colorTarget': 'Màu bản dịch',
  'web.translate.colorSource': 'Màu lời gốc',
  'web.translate.colorSpeaker': 'Màu tên người nói',
  'web.translate.colorTime': 'Màu giờ',
  'web.translate.background': 'Nền',
  'web.translate.backgroundOpacity': 'Độ đậm nền',
  'web.translate.colorDefault': 'Mặc định',
  'web.translate.colorCustom': 'Màu tự chọn',
  'web.translate.colorHex': 'Mã hex',
  'web.translate.colorPreset.muted': 'Xám đá',
  'web.translate.colorPreset.amber': 'Hổ phách',
  'web.translate.colorPreset.yellow': 'Vàng',
  'web.translate.colorPreset.rose': 'Hồng',
  'web.translate.colorPreset.violet': 'Tím',
  'web.translate.colorPreset.sky': 'Xanh trời',
  'web.translate.colorPreset.emerald': 'Xanh lục',
  'web.translate.colorPreset.cream': 'Kem',
  'web.translate.colorPreset.mist': 'Sương',
  'web.translate.colorPreset.sage': 'Xanh xám',
  'web.translate.colorPreset.black': 'Đen',
  'web.translate.colorPreset.navy': 'Xanh đêm',
  'web.translate.colorPreset.white': 'Trắng',
  'web.translate.contrastRatio': 'Độ tương phản {ratio}:1',
  'web.translate.contrastLow': 'Khó đọc: {ratio}:1 thấp hơn mức tối thiểu 4.5:1.',
  'web.translate.contrastOtherLight': 'Khó đọc ở giao diện sáng.',
  'web.translate.contrastOtherDark': 'Khó đọc ở giao diện tối.',
  'web.translate.font': 'Phông chữ',
  'web.translate.fontSans': 'Không chân',
  'web.translate.fontSerif': 'Có chân',
  'web.translate.fontMono': 'Đơn cách',
  'web.translate.fontLegible': 'Dễ đọc',
  'web.translate.lineHeight': 'Giãn dòng',
  'web.translate.lineHeightCompact': 'Hẹp',
  'web.translate.lineHeightNormal': 'Vừa',
  'web.translate.lineHeightRelaxed': 'Rộng',
  'web.translate.targetWeight': 'Độ đậm bản dịch',
  'web.translate.targetWeightRegular': 'Thường',
  'web.translate.targetWeightMedium': 'Vừa',
  'web.translate.targetWeightSemibold': 'Hơi đậm',
  'web.translate.targetWeightBold': 'Đậm',
  'web.translate.align': 'Căn lề',
  'web.translate.alignStart': 'Trái',
  'web.translate.alignCenter': 'Giữa',
  'web.translate.showTime': 'Hiện thời gian',
  'web.translate.appearanceReset': 'Về mặc định',
  'web.translate.stageFollowPage': 'Giống trang chính',
  'web.translate.context': 'Ngữ cảnh AI',
  'web.translate.contextNone': 'Không dùng',
  'web.translate.contextLocked': 'Bạn đổi được Ngữ cảnh AI khi cuộc trò chuyện này kết thúc.',
  'web.translate.contextLoading': 'Đang tải Ngữ cảnh AI…',
  'web.translate.contextUnavailable':
    'Chưa tải được Ngữ cảnh AI. Nếu bắt đầu ngay, cuộc trò chuyện sẽ không dùng ngữ cảnh này.',
  'web.translate.registerNeutral': 'Trung tính',
  'web.translate.registerFormal': 'Trang trọng',
  'web.translate.registerCasual': 'Thân mật',
  'web.translate.languagePair': 'Ngôn ngữ',
  'web.translate.languagePairSource': 'Gốc',
  'web.translate.languagePairTarget': 'Bản dịch',
  'web.translate.languagePairSwap': 'Đảo ngôn ngữ: dịch {from} sang {to}',
  'web.translate.languagePairSwapDetect': 'Đảo ngôn ngữ: không dùng được khi bật Tự nhận diện',
  'web.translate.autoDetect': 'Tự nhận diện',
  'web.translate.modeTwoWay': 'Hai chiều',
  'web.translate.modeOneWay': 'Một chiều',
  'web.translate.twoWayLanguageUnavailable': 'chưa có hai chiều',
  'web.translate.turnLanguage': 'Ngôn ngữ nói: {language}',
  'web.translate.twoWayUnavailable':
    'Tạm thời chỉ dịch một chiều, từ {from} sang {to}. Chatofy sẽ không dịch lời nói bằng {to}.',
  'web.translate.detectUnavailable':
    'Hiện chưa tự nhận diện được ngôn ngữ. Bạn chọn ngôn ngữ đang nói để tiếp tục nhé.',
  'web.translate.detectBusy':
    'Tự nhận diện đang bận. Bạn thử lại sau giây lát, hoặc chọn ngôn ngữ đang nói.',
  'web.translate.voiceDefault': 'Mặc định',
  'web.translate.voiceListFailed':
    'Chưa tải được danh sách giọng đọc. Giọng nam hoặc nữ bạn đã chọn vẫn áp dụng.',
  'web.translate.turnUnheard': 'Không đọc lượt này vì phần đọc đang chậm hơn lời nói.',
  'web.translate.transcriptListening': 'Đang nghe. Cuộc trò chuyện sẽ hiện ở đây khi có bản dịch.',
  'web.translate.transcriptAttribution': 'Bạn có thể đánh dấu ai đã nói từng lượt.',
  // Chỉ hiện ở lượt đã được chỉnh lại: "Bản nghe được" là đúng những gì Chatofy
  // nghe thấy, trước khi chỉnh, không phải một cách diễn đạt khác của cùng câu.
  'web.translate.sourceRawToggle': 'Bản nghe được',
  'web.translate.sourceRawLabel': 'Nghe được:',
  'web.translate.speakerUnknown': 'Ai đã nói?',
  'web.translate.speakerAsk': 'Đánh dấu người nói',
  'web.translate.speakerPending': 'Đang xác định…',
  'web.translate.speakerPendingAria':
    'Vẫn đang xác định ai đã nói. Bạn tự đánh dấu, hoặc chờ thêm.',
  'web.translate.speakerChange': '{name} đã nói. Đổi.',
  'web.translate.speakerNobody': 'Không ai',
  'web.translate.speakerAdd': 'Thêm người',
  'web.translate.speakerManage': 'Đổi tên hoặc xoá',
  'web.translate.speakerManageDone': 'Xong',
  'web.translate.speakerDefault': 'Người nói {number}',
  'web.translate.speakerNameFor': 'Tên của {name}',
  'web.translate.speakerRemove': 'Xoá {name}',
  'web.translate.speakerRemoveBlocked':
    '{name} đang gắn với một lượt nói. Bạn đổi lượt đó trước nhé.',
  'web.translate.speakerRemoveBlockedAria':
    'Không xoá được {name}: người này đang gắn với một lượt nói',
  'web.translate.speakerLimit': 'Tối đa {max} người',
  'web.translate.attributionStats':
    '{total} lượt · {automatic} tự gắn tên · {confirmed} do bạn đánh dấu · {fallback} chưa đánh dấu',
  'web.translate.attributionSuggestions':
    'gợi ý: {agreed} đồng ý, {changed} đã đổi, {unreviewed} chưa xem',
  'web.translate.micLevel': 'Mức âm micro',
  'web.translate.micNotFound': 'Không tìm thấy micro. Bạn cắm micro vào để bắt đầu trò chuyện nhé.',
  'web.translate.micDenied':
    'Trình duyệt đang chặn micro. Bạn cho phép ở thanh địa chỉ để bắt đầu trò chuyện nhé.',
  'web.translate.micBusy':
    'Một ứng dụng khác đang dùng micro. Bạn đóng ứng dụng đó rồi bắt đầu lại nhé.',
  'web.translate.serviceUnreachable':
    'Chưa kết nối được tới dịch vụ dịch nên chưa bắt đầu trò chuyện được. Bạn thử lại sau ít phút nhé.',
  'web.translate.micFailed': 'Chưa bật được micro. Bạn thử lại nhé.',
  'web.translate.micPausedDuringPlayback': 'Micro tạm dừng khi đang phát bản dịch',

  'web.translate.saveFailedRetryable':
    'Cuộc trò chuyện này chưa lưu xong. Lưu xong mới có trong Lịch sử.',
  'web.translate.saveFailedTerminal':
    'Không lưu được cuộc trò chuyện này, nên sẽ không có trong Lịch sử và không tạo được biên bản.',
  'web.translate.saveEditsFailed':
    'Chưa lưu được các thay đổi mới nhất. Cuộc trò chuyện vẫn có trong Lịch sử.',
  'web.translate.saveRetry': 'Lưu lần nữa',
  'web.translate.saving': 'Đang lưu…',
  'web.translate.recordingFailedRetryable':
    'Bản ghi âm chưa lưu xong. Cuộc trò chuyện vẫn có trong Lịch sử.',
  'web.translate.recordingFailedTerminal':
    'Không lưu được bản ghi âm nên không có tiếng để nghe lại. Cuộc trò chuyện vẫn có trong Lịch sử.',
  'web.translate.recordingUploading': 'Đang lưu bản ghi âm…',
  'web.translate.minutesNeedsSave': 'Cần lưu cuộc trò chuyện trước rồi mới tạo được biên bản.',

  // ---- web.translate.minutes ----
  'web.translate.minutesGenerating': 'Đang tóm tắt cuộc trò chuyện…',
  'web.translate.minutesEmpty':
    'Chưa có biên bản. Tạo biên bản để có tóm tắt, ý chính, quyết định và việc cần làm.',
  'web.translate.minutesNeedsTurns': 'Chưa có gì để tóm tắt. Bạn trò chuyện trước đã nhé.',
  'web.translate.minutesCopy': 'Sao chép',
  'web.translate.minutesCopiedToast': 'Đã sao chép biên bản',
  'web.translate.minutesCopyFailed': 'Chưa sao chép được biên bản. Bạn thử lại nhé.',

  'web.error.title': 'Có lỗi xảy ra',
  'web.error.retry': 'Thử lại',
  'web.error.appBody':
    'Trang này chưa tải được. Bạn thử lại nhé. Nếu vẫn lỗi, có thể dịch vụ dịch đang gặp sự cố.',
  'web.error.authBody':
    'Chưa hoàn tất được bước này. Có thể liên kết đã hết hạn. Bạn yêu cầu liên kết mới rồi thử lại nhé.',
  'web.error.pageDidNotLoad': 'Trang này chưa tải được. Bạn thử lại nhé.',
  'web.error.notFound': 'Không có trang này',
  'web.error.notFoundBody': 'Có thể địa chỉ đã đổi, hoặc liên kết bạn bấm đã cũ.',
  'web.error.goToStart': 'Về trang chủ',

  // ---- web.languageShort ----
  'web.languageShort.vi': 'Việt',
  'web.languageShort.en': 'Anh',
  'web.languageShort.zh': 'Trung',

  // ---- web.history ----
  'web.history.empty': 'Chưa có cuộc trò chuyện nào',
  'web.history.emptyBody':
    'Cuộc trò chuyện đã kết thúc sẽ nằm ở đây để bạn đọc lại và tóm tắt sau.',
  'web.history.searchLabel': 'Tìm cuộc trò chuyện',
  'web.history.searchPlaceholder': 'Tìm…',
  'web.history.searchNoResults': 'Không có cuộc trò chuyện nào khớp.',
  'web.history.clearSearch': 'Xoá tìm kiếm',
  'web.history.back': 'Quay lại Lịch sử',
  // The detail's overflow menu. Delete's second step happens beside the sentence
  // saying what it costs — under the header, or under the row it was chosen on.
  'web.history.moreActions': 'Thao tác khác',
  'web.history.rowActions': 'Thao tác khác cho {title}',
  'web.history.rename': 'Đổi tên',
  'web.history.copyTranscript': 'Sao chép bản chép lời',
  'web.history.transcriptCopied': 'Đã sao chép bản chép lời',
  'web.history.copyFailed': 'Chưa sao chép được bản chép lời. Bạn thử lại nhé.',
  'web.history.downloadTranscript': 'Tải bản chép lời',
  'web.history.downloadText': 'Văn bản (.txt)',
  'web.history.downloadMarkdown': 'Markdown (.md)',
  'web.history.downloadMarkdownMinutes': 'kèm biên bản',
  'web.history.downloadSubtitles': 'Phụ đề (.srt)',
  'web.history.subtitlesNeedTimes': 'Phụ đề cần ít nhất một dòng và mỗi dòng phải có mốc thời gian',
  'web.history.downloadRecording': 'Tải bản ghi âm',
  'web.history.preparingDownload': 'Đang chuẩn bị tệp…',
  'web.history.copying': 'Đang sao chép…',
  'web.history.downloadFailed': 'Chưa tải xuống được. Bạn thử lại nhé.',
  'web.history.deleteChoice': 'Xoá…',
  'web.history.renameLabel': 'Tiêu đề cuộc trò chuyện',
  'web.history.renameSave': 'Lưu',
  'web.history.renameSaving': 'Đang lưu…',
  'web.history.renameHint': 'Tối đa {max} ký tự.',
  'web.history.renameEmpty': 'Bạn chưa nhập tiêu đề.',
  'web.history.renameTooLong': 'Tiêu đề tối đa {max} ký tự.',
  'web.history.renameFailed': 'Chưa đổi tên được cuộc trò chuyện này. Bạn thử lại nhé.',
  'web.history.renameTitle': 'Đổi tên cuộc trò chuyện',
  'web.history.renamed': 'Đã đổi tên cuộc trò chuyện',
  'web.history.deleted': 'Đã xoá cuộc trò chuyện',
  'web.history.download': 'Tải xuống',
  'web.history.downloaded': 'Đã tải {file}',
  'web.history.tabMinutes': 'Biên bản',
  // Read after the tab's name when minutes exist; the dot beside it is decoration.
  'web.history.tabMinutesReady': '(đã có)',
  'web.history.listWidth': 'Độ rộng danh sách cuộc trò chuyện',
  'web.history.turnCount': '{count} lượt',
  'web.history.turnCountOne': '1 lượt',
  'web.history.duration': '{minutes} phút',
  'web.history.autoDetect': 'Tự nhận diện',
  'web.history.minutesReady': 'Có biên bản',
  'web.history.kindOneWay': 'Một chiều',
  'web.history.kindTwoWay': 'Hai chiều',
  'web.history.pairToSpoken': 'sang',
  'web.history.pairAndSpoken': 'và',
  'web.history.timeRange': '{start}–{end}',
  'web.history.speakerCount': '{count} người nói',
  'web.history.speakerCountOne': '1 người nói',
  'web.history.speakersNamed': '{count} người nói: {names}',
  'web.history.speakersNamedOne': '1 người nói: {names}',
  'web.history.recording': 'Bản ghi âm',
  'web.history.untitled': 'Cuộc trò chuyện chưa đặt tên',
  'web.history.cancel': 'Huỷ',
  'web.history.delete': 'Xoá',
  'web.history.deleteConfirm':
    'Xoá cuộc trò chuyện này cùng biên bản? Thao tác này không hoàn tác được.',
  'web.history.deleting': 'Đang xoá…',
  'web.history.deleteFailed': 'Chưa xoá được cuộc trò chuyện này. Bạn thử lại nhé.',
  'web.history.loading': 'Đang tải cuộc trò chuyện của bạn…',
  'web.history.loadFailed': 'Chưa tải được lịch sử. Bạn thử lại nhé.',
  'web.history.retry': 'Thử lại',
  'web.history.notFound': 'Cuộc trò chuyện này không còn nữa.',
  'web.history.notFoundBody':
    'Có thể cuộc trò chuyện đã bị xoá, hoặc Chatofy vừa không kết nối được tới máy chủ.',
  'web.history.speakerA': 'Người nói A',
  'web.history.speakerB': 'Người nói B',
  'web.history.playRecording': 'Phát bản ghi âm',
  'web.history.pauseRecording': 'Tạm dừng bản ghi âm',
  'web.history.playFrom': 'Phát từ {time}',
  'web.history.recordingLabel': 'Vị trí trong bản ghi âm',
  'web.history.recordingFailed': 'Chưa tải được bản ghi âm. Bạn tải lại trang để thử lại nhé.',
  'web.history.loadMore': 'Tải thêm',
  'web.history.loadMoreFailed': 'Chưa tải thêm được cuộc trò chuyện nào. Bạn thử lại nhé.',

  'web.preferences.audioHint': 'Áp dụng từ lần bắt đầu sau.',
  'web.preferences.audio.echoCancellationHint':
    'Giảm tiếng từ loa lọt vào micro. Khi tắt, micro tạm dừng lúc bản dịch đang phát.',
  'web.preferences.audio.noiseSuppressionHint': 'Lọc bỏ những âm thanh không phải giọng nói.',
  'web.preferences.audio.autoGainControlHint': 'Giữ âm lượng micro ổn định.',
  'web.preferences.audio.unsupported': 'Trình duyệt này chưa hỗ trợ.',
  'web.preferences.audio.conferenceNote':
    'Trong cuộc họp, nếu tắt khử vọng, người khác sẽ nghe thấy tiếng vọng của chính họ.',
  // AI Context — thư viện ngữ cảnh đã đặt tên.
  'web.preferences.aiContext': 'Ngữ cảnh AI',
  // The Settings pane's one line under its title; aiContextHint below is the longer
  // explanation, shown as the library's note.
  'web.preferences.aiContextDescription':
    'Những gì Chatofy nên biết trước khi cuộc trò chuyện bắt đầu.',
  'web.preferences.aiContextHint':
    'Cho Chatofy biết trước cuộc trò chuyện nói về gì: chủ đề, những cái tên sẽ nhắc tới, và cách dịch một số thuật ngữ. Chọn ngữ cảnh khi bắt đầu trò chuyện, ở đây hoặc trong tiện ích trình duyệt.',
  'web.preferences.aiContextHintTeam':
    'Cho Chatofy biết trước cuộc trò chuyện nói về gì: chủ đề, những cái tên sẽ nhắc tới, và cách dịch một số thuật ngữ. Chọn ngữ cảnh khi bắt đầu trò chuyện trên web. Tiện ích trình duyệt chỉ hiện các Ngữ cảnh AI cá nhân của bạn.',
  'web.preferences.aiContext.empty': 'Chưa có Ngữ cảnh AI nào. Tạo ngữ cảnh đầu tiên để bắt đầu.',
  'web.preferences.aiContext.new': 'Ngữ cảnh mới',
  'web.preferences.aiContext.edit': 'Sửa',
  'web.preferences.aiContext.viewOnly': 'Chỉ xem',
  // The editor group's heading when it holds a stored context.
  // The library group's heading; the editor group beside it is titled for its draft.
  'web.preferences.aiContext.libraryTitle': 'Ngữ cảnh của bạn',
  'web.preferences.aiContext.editTitle': 'Sửa ngữ cảnh',
  'web.preferences.aiContext.delete': 'Xoá',
  'web.preferences.aiContext.deleting': 'Đang xoá…',
  'web.preferences.aiContext.deleteFailed': 'Chưa xoá được ngữ cảnh này. Bạn thử lại nhé.',
  'web.preferences.aiContext.save': 'Lưu ngữ cảnh',
  'web.preferences.aiContext.cancel': 'Huỷ',
  'web.preferences.aiContext.saving': 'Đang lưu…',
  'web.preferences.aiContext.name': 'Tên',
  'web.preferences.aiContext.description': 'Cuộc trò chuyện nói về gì',
  'web.preferences.aiContext.descriptionHint':
    'Vài chữ thôi, như “nhận phòng khách sạn” hay “khám tim mạch”. Nhờ vậy Chatofy chọn đúng nghĩa khi một câu có thể hiểu theo hai cách.',
  'web.preferences.aiContext.keywords': 'Tên riêng và thuật ngữ sẽ nhắc tới',
  'web.preferences.aiContext.keywordsHint':
    'Tên riêng, thuật ngữ chuyên ngành, tên sản phẩm. Đây là những từ dễ bị nghe nhầm nhất.',
  'web.preferences.aiContext.keywordTooLong':
    'Có một dòng dài quá. Bạn rút gọn còn tối đa {max} ký tự, hoặc xoá dòng đó đi nhé.',
  'web.preferences.aiContext.keywordsTooMany':
    'Bạn đang có {count} thuật ngữ, tối đa là {max}. Bạn bớt vài từ trước khi lưu nhé.',
  'web.preferences.aiContext.glossary': 'Cách dịch mong muốn',
  'web.preferences.aiContext.glossaryLink': 'Bảng thuật ngữ',
  'web.preferences.aiContext.glossaryLinkNone': 'Không dùng',
  'web.preferences.aiContext.glossaryLinkHint': 'Chatofy dịch theo các thuật ngữ trong bảng này.',
  'web.preferences.aiContext.register': 'Văn phong',
  'web.preferences.aiContext.limitReached':
    'Bạn đã có số ngữ cảnh tối đa. Xoá bớt một ngữ cảnh rồi tạo mới nhé.',
  'web.preferences.aiContext.saveFailed':
    'Chưa lưu được ngữ cảnh này. Nội dung bạn nhập vẫn còn. Bạn thử lại nhé.',
  'web.preferences.aiContext.saveFailedElsewhere':
    'Chưa lưu được “{name}”. Bản nháp vẫn nằm trong thư viện bạn đã mở.',
  'web.preferences.aiContext.loadFailed':
    'Chưa tải được danh sách ngữ cảnh, nhưng bạn vẫn đang đăng nhập. Bạn kiểm tra kết nối rồi thử lại nhé.',

  'web.account.memberSince': 'Thành viên từ',
  'web.account.nameUnset': 'Chưa đặt',
  'web.account.loadFailed':
    'Chưa tải được thông tin tài khoản, nhưng bạn vẫn đang đăng nhập. Bạn kiểm tra kết nối rồi thử lại nhé.',
  'web.account.avatarChange': 'Đổi ảnh',
  'web.account.avatarRemove': 'Xoá ảnh',
  'web.account.avatarHint':
    'Hiện cạnh tên bạn ở đây và trên thanh bên. Ảnh vuông là đẹp nhất. Chúng tôi sẽ cắt lấy phần giữa.',
  'web.account.avatarNotAnImage': 'Tệp này không phải ảnh. Bạn chọn ảnh JPEG, PNG hoặc WebP nhé.',
  'web.account.avatarTooLarge': 'Ảnh này lớn quá. Bạn chọn ảnh dưới 256 KB nhé.',
  'web.account.avatarFailed': 'Chưa lưu được ảnh này. Bạn thử lại nhé.',
  'web.account.avatarUnavailable':
    'Chưa lưu được ảnh này, chưa có gì thay đổi. Bạn thử lại nhé. Nếu vẫn lỗi, bạn báo cho người quản lý máy chủ.',
  'web.account.security': 'Bảo mật',
  'web.account.thisBrowser': 'Trình duyệt này',
  'web.account.changePassword': 'Đổi mật khẩu',
  'web.account.changePasswordHint':
    'Đăng xuất các thiết bị khác của bạn và đóng mọi cuộc trò chuyện hay cuộc họp đang mở. Trình duyệt này vẫn đăng nhập.',
  'web.account.currentPassword': 'Mật khẩu hiện tại',
  'web.account.confirmNewPassword': 'Nhập lại mật khẩu mới',
  'web.account.changePasswordSubmit': 'Lưu mật khẩu mới',
  'web.account.changingPassword': 'Đang lưu…',
  'web.account.changePasswordCancel': 'Huỷ',
  'web.account.passwordsDoNotMatch': 'Hai mật khẩu mới chưa khớp nhau.',
  'web.account.passwordChanged': 'Đã đổi mật khẩu. Các thiết bị khác của bạn đã đăng xuất.',
  'web.account.currentPasswordWrong': 'Mật khẩu hiện tại chưa đúng.',
  'web.account.noPasswordYet':
    'Tài khoản này đăng nhập bằng Google và chưa có mật khẩu. Bạn bấm “Quên mật khẩu?” để đặt mật khẩu nhé.',
  'web.account.changePasswordThrottled': 'Bạn thử nhiều lần quá. Đợi một phút rồi thử lại nhé.',
  'web.account.changePasswordSessionExpired':
    'Bạn đã bị đăng xuất. Đăng nhập lại rồi đổi mật khẩu nhé.',
  'web.account.changePasswordInvalid': 'Bạn kiểm tra lại mật khẩu mới rồi thử lại nhé.',
  'web.account.changePasswordFailed':
    'Chưa đổi được mật khẩu, mật khẩu cũ vẫn dùng được. Bạn thử lại nhé.',
  'web.account.signOutHint':
    'Chỉ đăng xuất trình duyệt này. Các thiết bị khác vẫn đăng nhập tới khi hết hạn.',
  'web.account.buyTitle': 'Mua điểm',
  // Each offer's button; its accessible name adds the offer's own label.
  'web.account.buy': 'Mua',
  'web.account.buyTopupCard': '{credits} qua thẻ: {price}',
  'web.account.buyTopupQr': '{credits} qua VietQR: {price}',
  'web.account.railSandboxCard': 'Thanh toán thẻ đang ở chế độ thử, không trừ tiền thật.',
  'web.account.railSandboxQr': 'VietQR đang ở chế độ thử, không trừ tiền thật.',
  'web.account.checkoutOpening': 'Đang mở trang thanh toán…',
  'web.account.checkoutFailed': 'Chưa mở được trang thanh toán. Bạn thử lại nhé.',
  'web.account.checkoutReturned': 'Đã thanh toán xong. Số điểm của bạn đã cập nhật.',
  'web.account.manageSubscription': 'Quản lý thuê bao',
  'web.account.usageShowMore': 'Xem thêm',
  'web.billing.planTitle': 'Gói',
  'web.billing.yourPlan': 'Gói của bạn',
  'web.billing.freePrice': '{price} mỗi tháng',
  'web.billing.priceCard': '{price} mỗi tháng qua thẻ',
  'web.billing.pricePass': '{price} cho 30 ngày qua VietQR',
  'web.billing.featureCreditsMonthly': '{credits} điểm mỗi tháng',
  'web.billing.featureNoCarryOver': 'Điểm chưa dùng không cộng dồn sang tháng sau',
  'web.billing.featureCreditsCycle': '{credits} điểm mỗi chu kỳ',
  'web.billing.featureCycleReset': 'Làm mới khi sang chu kỳ mới',
  'web.billing.featurePayOptions': 'Thẻ tự gia hạn hằng tháng. Gói VietQR dùng 30 ngày.',
  'web.billing.featureTopups': 'Nạp thêm lúc nào cũng được. Điểm nạp thêm không hết hạn.',
  'web.billing.upgradeCard': 'Nâng cấp qua thẻ',
  'web.billing.upgradeQr': 'Nâng cấp qua VietQR',
  'web.billing.renewQr': 'Gia hạn qua VietQR',
  'web.billing.proRenewsOn': 'Thuê bao qua thẻ, gia hạn vào {date}',
  'web.billing.payWith': 'Thanh toán qua',
  'web.billing.methodCard': 'Thẻ',
  'web.billing.methodQr': 'VietQR',
  'web.billing.railSandboxBoth': 'Thanh toán đang ở chế độ thử, không trừ tiền thật.',
  'web.billing.usageToday': 'Hôm nay',
  'web.billing.usageYesterday': 'Hôm qua',
  'web.account.qrTitle': 'Quét bằng ứng dụng ngân hàng',
  'web.account.qrImageAlt': 'Mã VietQR để thanh toán {amount}',
  'web.account.qrAmount': 'Số tiền',
  'web.account.qrCode': 'Nội dung chuyển khoản',
  'web.account.qrCodeHint':
    'Giữ nguyên nội dung như trên. Chúng tôi dựa vào đó để khớp khoản chuyển với đơn của bạn.',
  'web.account.qrCopy': 'Sao chép',
  'web.account.qrCopied': 'Đã sao chép',
  'web.account.qrWaiting': 'Đang chờ bạn chuyển khoản…',
  'web.account.qrPaid': 'Đã nhận thanh toán. Số điểm của bạn đã cập nhật.',
  'web.account.qrExpired':
    'Mã này đã hết hạn. Nếu bạn đã chuyển khoản, chúng tôi vẫn cộng điểm cho bạn. Nếu chưa, bạn bắt đầu lại nhé.',
  'web.account.qrNeedsReview':
    'Chúng tôi đã nhận một khoản thanh toán nhưng chưa tự khớp được. Chúng tôi sẽ kiểm tra và cộng điểm cho bạn thủ công.',
  'web.account.qrClose': 'Đóng',

  // ---- web.settings ----
  'web.settings.nav': 'Các mục cài đặt',
  'web.settings.groupPersonal': 'Cá nhân',
  'web.settings.groupAccount': 'Tài khoản',
  'web.settings.groupWorkspace': 'Không gian làm việc',
  'web.settings.general': 'Chung',
  'web.settings.translation': 'Dịch',
  'web.settings.translationDescription':
    'Thiết lập sẵn cho mỗi cuộc trò chuyện mới, và cách trình duyệt xử lý micro của bạn.',
  'web.settings.account': 'Tài khoản',
  'web.settings.accountDescription':
    'Ảnh đại diện, tên, email, mật khẩu và đăng nhập trên trình duyệt này.',
  'web.settings.unsavedDraft': 'Bạn lưu hoặc huỷ Ngữ cảnh AI đang viết trước nhé.',
  'web.settings.backToList': 'Quay lại danh sách cài đặt',
  'web.settings.appearance': 'Giao diện',
  'web.settings.appearanceDescription': 'Ngôn ngữ Chatofy dùng với bạn, và giao diện trông ra sao.',
  'web.settings.audioDescription': 'Trình duyệt xử lý micro của bạn ra sao trước khi dịch.',
  'web.settings.billing': 'Điểm và gói',
  'web.settings.billingDescription': 'Số điểm, gói của bạn và điểm đã dùng vào đâu.',
  'web.settings.languageNote': 'Email Chatofy gửi bạn cũng dùng ngôn ngữ này.',
  'web.settings.interfaceLanguage': 'Ngôn ngữ giao diện',
  'web.settings.groupLanguages': 'Ngôn ngữ',
  'web.settings.groupVoice': 'Giọng đọc',
  'web.settings.groupDisplay': 'Hiển thị',
  'web.settings.groupMicrophone': 'Micro',
  'web.settings.groupDefaultContext': 'Ngữ cảnh AI mặc định',
  'web.settings.lockedWhileRunning':
    'Ngôn ngữ, giọng đọc và Ngữ cảnh AI không đổi được cho tới khi cuộc trò chuyện hiện tại kết thúc.',
  'web.settings.oneWayPair': 'Ngôn ngữ dịch một chiều',
  'web.settings.twoWayPair': 'Ngôn ngữ dịch hai chiều',
  'web.settings.saved': 'Đã lưu: {setting}',
  'web.settings.saveFailed': 'Chưa lưu được: {setting}. Trình duyệt này vẫn dùng lựa chọn của bạn.',
  'web.settings.photoChoose': 'Chọn ảnh',
  'web.settings.photoUpdated': 'Đã cập nhật ảnh đại diện',
  'web.settings.photoRemoved': 'Đã gỡ ảnh đại diện',
  'web.settings.contextSaved': 'Đã lưu “{name}”',
  'web.settings.contextDeleted': 'Đã xoá “{name}”',
  'web.settings.signOutTitle': 'Đăng xuất khỏi trình duyệt này?',
  'web.settings.signOutFailed': 'Chưa đăng xuất được. Bạn thử lại nhé.',

  'web.landing.heroTitle': 'Mỗi người một thứ tiếng, vẫn hiểu nhau.',
  'web.landing.heroBody':
    'Dịch giọng nói tức thì giữa tiếng Việt, tiếng Anh và tiếng Trung. Dùng ngay trên trình duyệt khi trò chuyện trực tiếp, trong cuộc họp video, hay trong cuộc gọi Google Meet, Zoom, Facebook.',
  'web.landing.meetingsStart': 'Tạo cuộc họp',
  'web.landing.demoListening': 'Đang nghe',
  'web.landing.demoSourceOne': 'Chào anh, mình muốn hỏi về lịch họp chiều nay.',
  'web.landing.demoTargetOne': "Hi, I'd like to ask about this afternoon's meeting schedule.",
  'web.landing.demoSourceTwo': 'Sure, it’s been moved to four o’clock.',
  'web.landing.demoTargetTwo': 'Vâng, cuộc họp dời sang bốn giờ rồi.',
  'web.landing.howTitle': 'Cách hoạt động',
  'web.landing.howBody': 'Ba điều nên biết trước khi bạn bật micro.',
  'web.landing.howOneTitle': 'Bấm bắt đầu, rồi cứ nói',
  'web.landing.howOneBody':
    'Không cần giữ nút. Bạn ngừng nói là hết lượt, khoảng một giây sau bản dịch sẽ phát.',
  'web.landing.howTwoTitle': 'Tự nhận diện tiếng Việt và tiếng Anh',
  'web.landing.howTwoBody':
    'Chatofy tự phân biệt tiếng Việt và tiếng Anh ngay khi bạn nói. Với tiếng Trung, bạn chọn ngôn ngữ trước khi bắt đầu.',
  'web.landing.howThreeTitle': 'Nghe bản dịch, khỏi phải đọc',
  'web.landing.howThreeBody': 'Chatofy đọc to bản dịch, chữ vẫn hiện trên màn hình.',
  'web.landing.meetingsTitle': 'Họp đa ngôn ngữ, dịch ngay khi nói',
  'web.landing.meetingsBody': 'Gửi một liên kết. Ai cũng theo dõi cuộc họp bằng tiếng của mình.',
  'web.landing.meetingsLinkTitle': 'Vào họp bằng liên kết',
  'web.landing.meetingsLinkBody':
    'Ai có tài khoản chỉ cần mở liên kết là vào được. Không cần cài gì.',
  'web.landing.meetingsHearTitle': 'Phụ đề và giọng đọc bằng tiếng của bạn',
  'web.landing.meetingsHearBody': 'Nghe và đọc lời từng người bằng ngôn ngữ bạn chọn.',
  'web.landing.meetingsChatTitle': 'Tin nhắn tự dịch',
  'web.landing.meetingsChatBody': 'Ai nhận tin nhắn cũng đọc bằng tiếng của mình.',
  'web.landing.meetingsMinutesTitle': 'Biên bản cuộc họp',
  'web.landing.meetingsMinutesBody':
    'Họp xong, bạn tạo biên bản gồm tóm tắt, quyết định và việc cần làm.',
  'web.landing.meetingsScope': 'Cuộc họp dịch qua lại giữa tiếng Việt, tiếng Anh và tiếng Trung.',
  // Vì sao khối này không nói giọng nói được xử lý ở đâu: xem chú thích trong bản
  // tiếng Anh.
  'web.landing.localTitle': 'Bản ghi âm của bạn đi đâu',
  'web.landing.localBody':
    'Dịch vụ dịch chỉ nhận chữ, không bao giờ nhận âm thanh của bạn. Dưới đây là những gì chúng tôi lưu và không lưu.',
  'web.landing.localKeptHistory':
    'Cuộc trò chuyện kết thúc thì bản ghi âm và bản chép lời nằm trong Lịch sử để bạn nghe lại, đọc lại.',
  'web.landing.localKeptLink':
    'Bản ghi âm nằm ở địa chỉ không ai đoán được. Ai có liên kết cũng mở được, nên giữ kín liên kết chính là giữ kín bản ghi âm.',
  'web.landing.localKeptPause':
    'Tạm dừng cuộc trò chuyện thì bản ghi âm cũng dừng. Chatofy không ghi âm và không dịch lời nói trong lúc tạm dừng.',
  'web.landing.localKeptDelete': 'Xoá cuộc trò chuyện là xoá luôn bản ghi âm.',
  'web.landing.localKeptMeeting':
    'Cuộc họp chỉ lưu lời nói và tin nhắn dưới dạng chữ, không lưu âm thanh. Ai đã tham gia đều đọc được. Hiện chưa xoá được.',
  'web.landing.surfacesTitle': 'Dùng Chatofy ở đâu',
  'web.landing.surfaceBrowserTitle': 'Trên trình duyệt',
  'web.landing.surfaceBrowserBody': 'Dịch cuộc trò chuyện hoặc mở cuộc họp, không cần cài gì.',
  'web.landing.surfaceExtensionTitle': 'Tiện ích cho Meet, Zoom và Facebook',
  'web.landing.surfaceExtensionBody': 'Dịch hai chiều ngay trong cuộc gọi bạn đang tham gia.',
  'web.landing.surfacePhoneTitle': 'Trên điện thoại',
  'web.landing.surfacePhoneBody': 'Tham gia được cuộc họp. Chưa có trên kho ứng dụng.',
  'web.landing.ctaTitle': 'Thử một cuộc trò chuyện',
  'web.landing.ctaBody': 'Chỉ cần micro và tài khoản. Không cần thẻ.',
  'web.landing.navMenu': 'Menu',
  'web.landing.navHow': 'Cách hoạt động',
  'web.landing.navLocal': 'Riêng tư',
  'web.landing.navSurfaces': 'Dùng ở đâu',
  'web.landing.heroTitleEmphasis': 'vẫn hiểu nhau',
  'web.landing.navModes': 'Tính năng',
  'web.landing.navUseCases': 'Tình huống',
  'web.landing.navPricing': 'Bảng giá',
  'web.landing.navFaq': 'Hỏi đáp',
  'web.landing.heroLanguagesLabel': 'Ngôn ngữ',
  'web.landing.heroPlatformsLabel': 'Dùng trên',
  'web.landing.heroPlatformBrowser': 'Trình duyệt',
  'web.landing.modesTitle': 'Đủ mọi thứ cho một cuộc trò chuyện',
  'web.landing.modesBody':
    'Trò chuyện trực tiếp, nghe một người nói, hay tổ chức cả cuộc họp. Rồi giữ lại những gì đã nói.',
  'web.landing.modeOneWayTitle': 'Nghe một người nói',
  'web.landing.modeOneWayBody':
    'Cho buổi nói chuyện, lớp học hay chuyến tham quan. Chọn ngôn ngữ người nói dùng, hoặc để Tự nhận diện phân biệt tiếng Việt với tiếng Anh, rồi nghe bằng tiếng của bạn.',
  'web.landing.modeTwoWayTitle': 'Trò chuyện trực tiếp',
  'web.landing.modeTwoWayBody':
    'Hai người, một màn hình. Mỗi người nói tiếng của mình và nghe người kia bằng tiếng đó. Hiện dùng cho tiếng Việt và tiếng Anh.',
  'web.landing.modeHistoryTitle': 'Giữ lại mọi cuộc trò chuyện',
  'web.landing.modeHistoryBody':
    'Nghe lại cuộc trò chuyện đã kết thúc, đọc lại, tải bản chép lời hoặc phụ đề, và tạo biên bản.',
  'web.landing.modeGlossaryTitle': 'Tên riêng và thuật ngữ của bạn',
  'web.landing.modeGlossaryBody':
    'Thêm tên riêng và thuật ngữ vào bảng thuật ngữ, Chatofy sẽ dịch đúng như vậy.',
  'web.landing.mockMeetingSubtitle': 'Mình bắt đầu với kế hoạch ra mắt nhé.',
  'web.landing.mockMeetingMessage': 'Họp xong mình gửi slide nhé.',
  'web.landing.mockHistoryOne': 'Nhận phòng khách sạn',
  'web.landing.mockHistoryTwo': 'Gọi cho nhà cung cấp',
  'web.landing.mockHistoryThree': 'Bài giảng về phố cổ',
  'web.landing.useCasesTitle': 'Cho những tình huống thật',
  'web.landing.useCasesBody': 'Ở bất cứ đâu hai ngôn ngữ gặp nhau.',
  'web.landing.useTravelTitle': 'Du lịch',
  'web.landing.useTravelBody':
    'Hỏi đường, nhận phòng, gọi món. Mỗi người nói tiếng của mình. Hiện dùng cho tiếng Việt và tiếng Anh.',
  'web.landing.useFamilyTitle': 'Người thân ở nước ngoài',
  'web.landing.useFamilyBody':
    'Trò chuyện với người thân nói tiếng khác, ngay trong cuộc gọi Meet, Zoom hay Facebook bạn vẫn dùng.',
  'web.landing.usePartnersTitle': 'Đối tác và khách hàng',
  'web.landing.usePartnersBody':
    'Gửi một liên kết họp. Ai cũng theo dõi bằng tiếng của mình, và họp xong bạn có thể tạo biên bản.',
  'web.landing.useStudyTitle': 'Lớp học và bài giảng',
  'web.landing.useStudyBody': 'Nghe bài giảng bằng ngôn ngữ khác, rồi đọc lại trong Lịch sử.',
  'web.landing.surfaceStatusBrowser': 'Dùng được ngay',
  'web.landing.surfaceStatusExtension': 'Tải về từ Chatofy',
  'web.landing.surfaceStatusPhone': 'Đang phát triển',
  'web.landing.pricingTitle': 'Bắt đầu với điểm miễn phí',
  'web.landing.pricingBody':
    'Bạn trả bằng điểm: trừ theo phút trong lúc dịch, mỗi lần tạo biên bản trừ thêm một khoản nhỏ cố định. Tài khoản nào cũng có điểm miễn phí mỗi tháng.',
  'web.landing.pricingLink': 'Xem gói và điểm nạp thêm',
  'web.landing.faqTitle': 'Câu hỏi thường gặp',
  'web.landing.faqLanguagesQuestion': 'Chatofy dịch được những ngôn ngữ nào?',
  'web.landing.faqLanguagesAnswer':
    'Tiếng Việt, tiếng Anh và tiếng Trung. Tự nhận diện phân biệt tiếng Việt và tiếng Anh ngay khi bạn nói. Với tiếng Trung, bạn chọn ngôn ngữ trước khi bắt đầu. Trò chuyện trực tiếp hiện dùng cho tiếng Việt và tiếng Anh.',
  'web.landing.faqWaitQuestion': 'Bao lâu thì nghe được bản dịch?',
  'web.landing.faqWaitAnswer':
    'Khoảng một giây sau khi bạn ngừng nói. Bạn ngừng là hết lượt, nên không cần giữ nút nào.',
  'web.landing.faqHeadphonesQuestion': 'Có cần tai nghe không?',
  'web.landing.faqHeadphonesAnswer':
    'Thường thì không. Khử vọng bật sẵn, nên micro vẫn nghe trong lúc bản dịch phát ra loa. Nếu đeo tai nghe, bạn có thể tắt khử vọng trong cài đặt âm thanh. Khi đó micro sẽ tạm dừng lúc bản dịch đang phát.',
  'web.landing.faqRecordingsQuestion': 'Chatofy làm gì với bản ghi âm của tôi?',
  'web.landing.faqRecordingsAnswer':
    'Dịch vụ dịch chỉ nhận chữ, không bao giờ nhận âm thanh của bạn. Cuộc trò chuyện đã kết thúc nằm trong Lịch sử cùng bản ghi âm. Xoá cuộc trò chuyện là xoá luôn bản ghi âm. Cuộc họp chỉ lưu chữ, không lưu âm thanh.',
  'web.landing.faqCostQuestion': 'Dùng Chatofy có tốn tiền không?',
  'web.landing.faqCostAnswer':
    'Tài khoản nào cũng có điểm miễn phí mỗi tháng. Điểm trừ theo phút trong lúc dịch, mỗi lần tạo biên bản trừ thêm một khoản nhỏ cố định. Gói trả phí và điểm nạp thêm có trên trang Bảng giá, nhưng chưa mở bán cho mọi người.',
  'web.landing.faqExtensionQuestion':
    'Có dùng được trong cuộc gọi Google Meet, Zoom hay Facebook không?',
  'web.landing.faqExtensionAnswer':
    'Có, nhờ tiện ích Chrome dịch hai chiều ngay trong cuộc gọi. Với Zoom, bạn dùng bản web, không phải ứng dụng máy tính. Tiện ích chưa có trên Chrome Web Store, nên bạn tải về từ trang web Chatofy.',
  'web.landing.faqAccountQuestion': 'Không có tài khoản thì vào họp được không?',
  'web.landing.faqAccountAnswer':
    'Chưa được. Ai có tài khoản đều vào được từ liên kết cuộc họp, không cần cài gì.',
  'web.landing.faqPhoneQuestion': 'Có ứng dụng điện thoại không?',
  'web.landing.faqPhoneAnswer':
    'Đang phát triển. Ứng dụng đã vào được cuộc họp, nhưng chưa có trên kho ứng dụng.',
  'web.landing.footerProduct': 'Sản phẩm',
  'web.landing.footerOnThisPage': 'Trên trang này',
  'web.landing.footerResources': 'Tài nguyên',
  'web.landing.footerLanguages': 'Ngôn ngữ',
  'web.landing.footerMarkdownHome': 'Trang này dạng Markdown',
  'web.landing.footerMarkdownPricing': 'Bảng giá dạng Markdown',
  'web.landing.mockOneWaySource': 'Today we will walk through the old quarter and its history.',
  'web.landing.mockOneWayTarget': '今天我们将走访老城区，了解它的历史。',
  'web.landing.mockTwoWaySourceOne': 'Anh có cần tôi gọi taxi không?',
  'web.landing.mockTwoWayTargetOne': 'Would you like me to call you a taxi?',
  'web.landing.mockTwoWaySourceTwo': 'Yes, please. To the airport.',
  'web.landing.mockTwoWayTargetTwo': 'Vâng, cho tôi ra sân bay.',
  'web.landing.mockTermOneSource': 'Phố cổ',
  'web.landing.mockTermOneTarget': 'Old Quarter',
  'web.landing.mockTermTwoSource': 'Bánh mì',
  'web.landing.mockTermTwoTarget': 'Banh mi',
  'web.landing.mockTermThreeSource': 'Hội An',
  'web.landing.mockTermThreeTarget': 'Hoi An',

  // ---- web.pricing ----
  'web.pricing.title': 'Bảng giá',
  'web.pricing.intro': 'Bạn trả phí dịch bằng điểm. Một điểm là một phút phụ đề đã dịch.',
  'web.pricing.notOpen':
    'Chưa mở bán cho mọi người. Chatofy là đồ án tốt nghiệp phi thương mại, chỉ chủ dự án mới mua được.',
  'web.pricing.startFree': 'Dùng miễn phí',
  'web.pricing.freeSummary':
    '{credits} điểm mỗi tháng. Điểm chưa dùng không cộng dồn sang tháng sau.',
  'web.pricing.proSummary': '{credits} điểm mỗi chu kỳ, làm mới khi sang chu kỳ sau.',
  'web.pricing.proPriceCard': '{price} mỗi tháng qua thẻ, tự gia hạn',
  'web.pricing.proPricePass': '{price} cho 30 ngày qua VietQR, không tự gia hạn',
  'web.pricing.topupsTitle': 'Nạp thêm',
  'web.pricing.topupsSummary': 'Điểm không bao giờ hết hạn, dùng sau điểm của gói.',
  'web.pricing.topupPrice': '{usd} qua thẻ · {vnd} qua VietQR',
  'web.pricing.footnoteUnits':
    'Phụ đề tốn 1 điểm mỗi phút, hoặc 2 điểm nếu có đọc to bản dịch. Mỗi biên bản cuộc họp tốn 3 điểm.',
  'web.pricing.footnoteLanguages': 'Mỗi ngôn ngữ dịch thêm trong cuộc họp tính thêm đúng mức đó.',
  'web.pricing.pricesUnavailable': 'Hiện chưa tải được giá. Bạn thử lại sau nhé.',

  // ---- web.extensionPage: trang /extension ----
  'web.extensionPage.title': 'Dịch ngay trong cuộc gọi',
  'web.extensionPage.intro':
    'Chatofy dịch ngay trong cuộc gọi Google Meet, Zoom bản web và Facebook. Mọi người nói gì, bạn đều nghe bằng tiếng của bạn. Bật thêm một tuỳ chọn là họ cũng nghe bạn bằng tiếng của họ.',
  'web.extensionPage.notInStore':
    'Tiện ích chưa có trên Chrome Web Store. Bạn tải về ở đây rồi tự thêm vào trình duyệt, chỉ mất vài phút.',
  'web.extensionPage.releaseMeta': 'Phiên bản {version} · {date} · {size}',
  'web.extensionPage.download': 'Tải tiện ích',
  'web.extensionPage.howToInstall': 'Xem cách cài',
  'web.extensionPage.releaseNotes': 'Có gì mới trong bản này',
  'web.extensionPage.browsers':
    'Dành cho Google Chrome trên máy tính. Edge và Brave cũng dựa trên Chromium nên nhiều khả năng chạy được, nhưng chúng tôi chưa thử. Không dùng được trên Firefox, trên điện thoại hay trong ứng dụng Zoom trên máy tính.',
  'web.extensionPage.noRelease': 'Phiên bản đầu tiên sắp ra mắt. Bạn ghé lại trang này sau.',
  'web.extensionPage.unavailable': 'Chưa kiểm tra được phiên bản mới nhất. Bạn thử lại nhé.',
  'web.extensionPage.onGithub': 'Xem trên GitHub',
  'web.extensionPage.navLabel': 'Tiện ích trình duyệt',
  'web.extensionPage.navShort': 'Tiện ích',
  'web.extensionPage.entryHero': 'Dùng ngay trong Google Meet và Zoom',
  'web.extensionPage.entryConference': 'Bạn họp trên Google Meet hay Zoom?',
  'web.extensionPage.entryConferenceLink': 'Dịch bằng tiện ích Chatofy',
  'web.extensionPage.onThisPage': 'Trên trang này',
  'web.extensionPage.heroShotAlt':
    'Cửa sổ Chatofy mở trên thẻ Google Meet khi bạn chưa đăng nhập, có nút “Đăng nhập trên web”.',
  'web.extensionPage.installTitle': 'Cài tiện ích',
  'web.extensionPage.installBody':
    'Ba bước, chỉ làm một lần. Sau đó Chatofy nằm sẵn trong trình duyệt như mọi tiện ích khác.',
  'web.extensionPage.installStepOne':
    'Tải tệp zip về rồi giải nén vào một chỗ cố định, ví dụ thư mục Documents. Bạn sẽ có thư mục chatofy-extension. Trình duyệt chạy Chatofy từ chính thư mục này, nên bạn đừng chuyển đi chỗ khác hay xoá.',
  'web.extensionPage.installStepTwo':
    'Mở chrome://extensions (Edge: edge://extensions, Brave: brave://extensions) và bật “Chế độ dành cho nhà phát triển”. Trên Chrome và Brave, công tắc này nằm ở góc trên bên phải. Trên Edge thì ở cột bên trái. Sau đó bấm “Tải tiện ích đã giải nén” và chọn thư mục chatofy-extension, tức là thư mục có tệp manifest.json ngay bên trong.',
  'web.extensionPage.installStepThree':
    'Ghim Chatofy lên thanh công cụ cho dễ tìm: bấm biểu tượng mảnh ghép, rồi bấm biểu tượng ghim cạnh Chatofy.',
  'web.extensionPage.installShotAlt':
    'Trang Tiện ích của Chrome: đã bật “Chế độ dành cho nhà phát triển”, nút “Tải tiện ích đã giải nén” ở góc trên bên trái, và Chatofy đã có trong danh sách.',
  'web.extensionPage.useTitle': 'Dùng trong cuộc gọi',
  'web.extensionPage.useStepOne': 'Bấm biểu tượng Chatofy rồi đăng nhập bằng tài khoản Chatofy.',
  'web.extensionPage.useNoAccount': 'Chưa có tài khoản? Tạo tài khoản',
  'web.extensionPage.useStepTwo':
    'Chọn ngôn ngữ: tiếng mọi người nói trong cuộc gọi, và tiếng bạn muốn nghe.',
  'web.extensionPage.useStepThree':
    'Vào cuộc gọi trên Google Meet, Zoom bản web hoặc Facebook, rồi bật Chatofy theo một trong ba cách: bấm biểu tượng rồi bấm “{start}”, nhấn Alt+Shift+C, hoặc nhấp chuột phải vào cuộc gọi và chọn Chatofy.',
  'web.extensionPage.useStepFour':
    'Lần đầu bật, Chatofy nói rõ sẽ ghi âm những gì. Bạn nhớ báo cho mọi người trong cuộc gọi, vì ứng dụng của họ sẽ không báo.',
  'web.extensionPage.useFacebook':
    'Cuộc gọi Facebook mở trong cửa sổ không có thanh công cụ, nên không có biểu tượng để bấm. Ở đó, bạn bật Chatofy bằng Alt+Shift+C hoặc menu chuột phải.',
  'web.extensionPage.useVoiceTitle': 'Cho người khác nghe bản dịch lời bạn',
  'web.extensionPage.useVoiceBody':
    'Bật “{setting}” trong cửa sổ Chatofy khi đang ở thẻ cuộc gọi. Bạn cũng có thể bật bất cứ lúc nào trong phần cài đặt của tiện ích: bấm “{settingsPage}” trong cửa sổ Chatofy rồi mở mục “{translation}”. Nếu Chrome chưa cho dùng micro, bạn bấm “{popupAllow}” (hoặc “{action}” trong phần cài đặt): Chatofy mở một trang để trình duyệt hỏi, và chỉ hỏi một lần. Lần đầu bật tuỳ chọn này, bạn tải lại trang cuộc gọi rồi bật lại Chatofy bằng Alt+Shift+C hoặc menu chuột phải. Khi Chatofy chạy, người khác nghe giọng đọc bản dịch thay cho giọng thật của bạn.',
  'web.extensionPage.useCredits':
    'Dịch cuộc gọi cũng trừ điểm trong tài khoản Chatofy, như khi dùng trên web. Cửa sổ Chatofy cho biết bạn còn bao nhiêu điểm.',
  'web.extensionPage.usePricing': 'Xem bảng giá',
  'web.extensionPage.updateTitle': 'Cập nhật',
  'web.extensionPage.updateLead':
    'Khi có bản mới, cửa sổ Chatofy hiện nút “Cập nhật”. Bạn bấm vào, lần đầu thì chọn thư mục Chatofy, vậy là xong. Bạn không phải đăng nhập lại, cài đặt cũng giữ nguyên.',
  'web.extensionPage.updateFirstVersion':
    'Nút này có từ bản 0.4.0. Nếu bạn đang dùng bản cũ hơn, hãy cập nhật thủ công một lần theo hướng dẫn bên dưới. Từ lần sau, bạn chỉ cần bấm một nút.',
  'web.extensionPage.updateManualTitle': 'Cập nhật thủ công',
  'web.extensionPage.updateStepOne':
    'Tải bản mới ở trang này rồi giải nén ra một chỗ khác với thư mục cũ. Bạn sẽ có một thư mục chatofy-extension mới.',
  'web.extensionPage.updateStepTwo':
    'Mở chrome://extensions, bấm “Tải tiện ích đã giải nén” rồi chọn thư mục mới này. Bản mới sẽ thay bản cũ, bạn không phải đăng nhập lại và cài đặt vẫn giữ nguyên. Sau đó bạn có thể xoá thư mục cũ.',
  'web.extensionPage.updateSameFolder':
    'Nếu bạn giải nén đè lên đúng thư mục Chrome đang dùng, chỉ cần bấm mũi tên tải lại ở mục Chatofy trong chrome://extensions, hoặc bấm “{restart}” trong phần cài đặt của tiện ích, ở mục “{about}”. Đừng bấm “Xoá” ở mục Chatofy, vì khi đó bạn sẽ phải đăng nhập và cài đặt lại từ đầu.',
  'web.extensionPage.permissionsTitle': 'Chatofy cần những quyền nào',
  'web.extensionPage.permissionsBody':
    'Chrome liệt kê những gì Chatofy được truy cập ở mục “Chi tiết” trong chrome://extensions. Dưới đây là lý do Chatofy cần từng quyền.',
  'web.extensionPage.permTabCaptureLabel': 'Âm thanh cuộc gọi',
  'web.extensionPage.permTabCapture':
    'Nghe âm thanh của thẻ cuộc gọi nơi bạn bật Chatofy. Chatofy dịch chính phần âm thanh này.',
  'web.extensionPage.permOffscreenLabel': 'Phát bản dịch',
  'web.extensionPage.permOffscreen':
    'Phát bản dịch cho bạn nghe. Tiện ích phải có một trang ẩn riêng thì mới phát được âm thanh.',
  'web.extensionPage.permStorageLabel': 'Lưu trữ',
  'web.extensionPage.permStorage':
    'Nhớ trạng thái đăng nhập, ngôn ngữ, giọng đọc và cài đặt của bạn trên máy này.',
  'web.extensionPage.permActiveTabLabel': 'Thẻ bạn chọn',
  'web.extensionPage.permActiveTab':
    'Chatofy chỉ ghi âm được thẻ do chính bạn bật, bằng biểu tượng, phím tắt hoặc menu chuột phải.',
  'web.extensionPage.permContextMenusLabel': 'Menu chuột phải',
  'web.extensionPage.permContextMenus':
    'Thêm Chatofy vào menu chuột phải, cho những cửa sổ cuộc gọi không có thanh công cụ.',
  'web.extensionPage.permScriptingLabel': 'Dịch lời bạn nói',
  'web.extensionPage.permScripting':
    'Chỉ dùng khi bạn bật “{setting}”: Chatofy thêm vào trang cuộc gọi phần cần thiết để người khác nghe được bản dịch lời bạn. Khi tắt, Chatofy không thêm gì.',
  'web.extensionPage.permSitesLabel': 'Trang cuộc gọi',
  'web.extensionPage.permSites':
    'Hiện khung Chatofy trong Google Meet, Zoom bản web và cuộc gọi Facebook, không hiện ở đâu khác. Trên Facebook, khung chỉ hiện ở trang cuộc gọi chứ không hiện trên toàn bộ Facebook.',
  'web.extensionPage.permServerLabel': 'Máy chủ Chatofy',
  'web.extensionPage.permServer':
    'Kết nối tới tài khoản Chatofy của bạn để dịch và hiện số điểm còn lại.',
  'web.extensionPage.permMicrophoneLabel': 'Micro',
  'web.extensionPage.permMicrophone':
    'Tiện ích không thể xin quyền này lúc bạn thêm vào trình duyệt. Khi bạn bật “{setting}” mà Chrome chưa cho dùng micro, bạn bấm “{popupAllow}” (hoặc “{action}” trong phần cài đặt của tiện ích): Chatofy mở một trang riêng để trình duyệt hỏi bạn, và chỉ hỏi một lần.',
  'web.extensionPage.permissionsOff':
    'Bạn có thể tắt Chatofy riêng cho Google Meet, Zoom hoặc Facebook trong phần cài đặt của tiện ích: bấm “{settingsPage}” trong cửa sổ Chatofy rồi mở mục “{sites}”. Muốn thu hồi hẳn quyền truy cập, bạn mở chrome://extensions, bấm “Chi tiết” ở mục Chatofy rồi chỉnh phần “Quyền truy cập vào trang web”.',
  'web.extensionPage.troubleTitle': 'Khi gặp trục trặc',
  'web.extensionPage.troubleShortcutQuestion': 'Nhấn Alt+Shift+C mà không có gì xảy ra',
  'web.extensionPage.troubleShortcutAnswer':
    'Có thể tiện ích khác đã dùng tổ hợp phím này, nên trình duyệt không gán cho Chatofy nữa. Bạn tự đặt phím tắt ở chrome://extensions/shortcuts, hoặc dùng menu chuột phải.',
  'web.extensionPage.troubleMicrophoneQuestion': 'Người khác không nghe được bản dịch lời tôi nói',
  'web.extensionPage.troubleMicrophoneAnswer':
    'Bạn kiểm tra xem đã bật “{setting}” và đã tải lại trang cuộc gọi chưa. Nếu trước đó trình duyệt đã chặn micro thì sẽ không hỏi lại nữa. Khi đó, bạn mở chrome://settings/content/microphone, gỡ Chatofy khỏi danh sách bị chặn, rồi bấm “{popupAllow}” trong cửa sổ Chatofy khi đang ở thẻ cuộc gọi, hoặc bấm “{action}” trong phần cài đặt của tiện ích, ở mục “{translation}”.',
  'web.extensionPage.troubleZoomQuestion': 'Trên Zoom không có gì xảy ra',
  'web.extensionPage.troubleZoomAnswer':
    'Ứng dụng Zoom trên máy tính không phải thẻ trình duyệt, nên Chatofy không dùng được ở đó. Bạn mở liên kết cuộc gọi Zoom và chọn tham gia từ trình duyệt.',
  'web.extensionPage.troubleManifestQuestion':
    'Trình duyệt báo “Tệp kê khai bị thiếu hoặc không thể đọc được”',
  'web.extensionPage.troubleManifestAnswer':
    'Bạn đã chọn nhầm thư mục. Chọn thư mục có tệp manifest.json nằm ngay bên trong, không phải thư mục bọc ngoài hay tệp zip.',
  'web.extensionPage.troubleDeveloperModeQuestion':
    'Trình duyệt cảnh báo về tiện ích ở chế độ dành cho nhà phát triển',
  'web.extensionPage.troubleDeveloperModeAnswer':
    'Tiện ích nào thêm từ thư mục cũng bị cảnh báo như vậy. Bạn cứ để Chatofy bật.',
  'web.extensionPage.privacyTitle': 'Quyền riêng tư',
  'web.extensionPage.privacyRecording':
    'Khi chạy, Chatofy ghi âm cuộc gọi và gửi tới máy chủ Chatofy để dịch. Ứng dụng của người khác sẽ không báo cho họ, nên bạn hãy nói trước với mọi người. Suốt thời gian đó, màn hình luôn có dấu hiệu đang ghi âm.',
  'web.extensionPage.privacySignIn':
    'Trạng thái đăng nhập chỉ lưu trên máy này, không đồng bộ sang trình duyệt khác của bạn.',

  // ---- web.conference ----
  'web.conference.joining': 'Đang vào…',
  // ---- web.conference: in-call control bar ----
  'web.conference.showRoster': 'Hiện người tham gia',
  // ---- web.conference: trạng thái ngoại lệ ----
  'web.conference.permissionDeniedHint':
    'Bạn cho phép camera và micro trong cài đặt trang của trình duyệt, rồi tải lại trang này.',
  // ---- web.conference: mở khoá âm thanh ----
  'web.conference.audioBlocked': 'Trình duyệt đang chặn âm thanh.',
  'web.conference.enableAudio': 'Bật âm thanh',
  // ---- web.conference: landing and pre-join room ----
  'web.conference.newMeeting': 'Cuộc họp mới',
  'web.conference.codeOrLink': 'Mã hoặc liên kết cuộc họp',
  'web.conference.codeOrLinkPlaceholder': 'Dán liên kết hoặc nhập mã',
  'web.conference.joinAction': 'Vào họp',
  'web.conference.joiningAs': 'Vào họp với tên {name}',
  'web.conference.landingLead': 'Họp đa ngôn ngữ, có giọng đọc và phụ đề dịch trực tiếp.',
  'web.conference.readyToJoin': 'Sẵn sàng vào họp?',
  'web.conference.joinNow': 'Vào ngay',
  'web.conference.microphone': 'Micro',
  'web.conference.camera': 'Camera',
  'web.conference.defaultDevice': 'Mặc định của hệ thống',
  'web.conference.noCameraPreview': 'Camera đang tắt',
  'web.conference.micLevel': 'Mức âm micro',
  'web.conference.translatedVoiceChip': 'Giọng đọc: {gender} · {speed}×',
  'web.conference.translatedVoiceHint':
    'Người khác nghe bản dịch lời bạn bằng giọng đọc này. Đây cũng là cài đặt ở trang Dịch.',
  'web.conference.showQr': 'Hiện mã QR',
  'web.conference.qrTitle': 'Vào từ điện thoại',
  'web.conference.qrLabel': 'Mã QR để vào cuộc họp',
  'web.conference.qrHint': 'Quét mã này bằng camera điện thoại để mở cuộc họp.',
  'web.conference.micOn': 'Micro đang bật',
  'web.conference.micOff': 'Micro đang tắt',
  'web.conference.camOn': 'Camera đang bật',
  'web.conference.camOff': 'Camera đang tắt',
  'web.conference.chatEmptyHint': 'Mỗi người đọc tin nhắn bằng tiếng của mình.',
  'web.conference.copyInviteLink': 'Sao chép liên kết mời',
  'web.conference.inviteLinkCopied': 'Đã sao chép liên kết',
  'web.conference.meetingCode': 'Mã cuộc họp',
  'web.conference.rosterWidth': 'Độ rộng khung tin nhắn',
  'web.conference.soundCaptionsTitle': 'Phụ đề và âm thanh',
  'web.conference.captionsShow': 'Hiện phụ đề',
  'web.conference.captionSize': 'Cỡ chữ phụ đề',
  'web.conference.originalVolume': 'Giọng gốc',
  'web.conference.originalVolumeAria': 'Âm lượng giọng gốc',
  'web.conference.originalVolumeHint': 'Giảm xuống để nghe bản dịch rõ hơn.',
  'web.conference.roomGoneHint':
    'Bạn kiểm tra lại liên kết, hoặc nhờ người mời gửi liên kết mới nhé.',
  'web.conference.lobbyHeading': 'Bắt đầu hoặc vào cuộc họp',
  'web.conference.joinWithCode': 'Vào bằng mã',
  'web.conference.joinDialogTitle': 'Vào cuộc họp',
  'web.conference.joinDialogHint': 'Nhập mã cuộc họp, hoặc dán liên kết mời.',
  'web.conference.codeInvalid': 'Đây không phải mã hay liên kết mời cuộc họp.',
  'web.conference.cancel': 'Huỷ',
  'web.conference.createFailedToast': 'Chưa mở được cuộc họp',
  'web.conference.minutesReady': 'Đã có biên bản cuộc họp',
  'web.conference.minutesFailedToast': 'Chưa tạo được biên bản',
  'web.meta.conference': 'Cuộc họp · Chatofy',
  'web.meta.glossary': 'Bảng thuật ngữ · Chatofy',
  'web.meta.invite': 'Lời mời vào nhóm · Chatofy',
  'web.invite.heading': 'Lời mời vào nhóm',
  'web.invite.signInPrompt': 'Bạn đăng nhập bằng email đã nhận lời mời này nhé.',
  'web.invite.createAccount': 'Tạo tài khoản',
  'web.invite.pendingAdmin': 'Bạn được mời vào nhóm với vai trò quản trị viên.',
  'web.invite.pendingMember': 'Bạn được mời vào nhóm với vai trò thành viên.',
  'web.invite.invitedByAsAdmin': '{email} mời bạn · vào với vai trò quản trị viên',
  'web.invite.invitedByAsMember': '{email} mời bạn · vào với vai trò thành viên',
  'web.invite.whatJoiningMeans':
    'Bạn sẽ dùng chung bảng thuật ngữ và Ngữ cảnh AI của nhóm. Lịch sử, cuộc họp và điểm vẫn là của riêng bạn.',
  'web.invite.join': 'Tham gia nhóm',
  'web.invite.joined': 'Bạn đã tham gia nhóm.',
  'web.invite.openGlossary': 'Mở bảng thuật ngữ',
  'web.invite.alreadyMember': 'Bạn đã ở trong nhóm này.',
  'web.invite.used': 'Lời mời này đã dùng rồi.',
  'web.invite.revoked': 'Lời mời này đã bị thu hồi.',
  'web.invite.expired': 'Lời mời này đã hết hạn. Bạn xin lời mời mới nhé.',
  'web.invite.wrongAccount':
    'Lời mời này gửi tới một email khác. Bạn đăng nhập bằng email đó để nhận lời mời nhé.',
  'web.invite.invalid': 'Liên kết mời này không dùng được. Bạn xin lời mời mới nhé.',
  'web.invite.loadFailed': 'Chưa tải được lời mời này. Bạn thử lại nhé.',
  'web.invite.teamCap': 'Bạn đã ở trong {max} nhóm. Rời một nhóm để tham gia nhóm này.',
  'web.invite.teamFull': 'Nhóm này đã đủ người. Bạn nhờ chủ nhóm dành chỗ nhé.',
  'web.invite.joinedToast': 'Bạn đã tham gia {name}',
  'web.workspace.label': 'Không gian làm việc',
  'web.workspace.personal': 'Cá nhân',
  'web.workspace.teamGlossaries': 'Bảng thuật ngữ của nhóm',
  'web.workspace.teamContexts': 'Ngữ cảnh AI của nhóm',
  'web.workspace.sharedWith': 'Dùng chung với {count} thành viên của {name}',
  'web.workspace.sharedWithOnlyYou': 'Hiện chỉ có bạn trong {name}',
  'web.workspace.editOwn': 'bạn sửa được những gì mình tạo',
  'web.workspace.editAll': 'bạn sửa được mọi thứ ở đây',
  'web.workspace.switchTo': 'Đổi không gian làm việc',
  'web.workspace.manageTeams': 'Quản lý nhóm',
  'web.workspace.manageTeam': 'Quản lý nhóm này',
  'web.workspace.createTeam': 'Tạo nhóm',
  'web.workspace.teamSubline': 'Nhóm · {role}',
  'web.workspace.current': 'Đổi không gian làm việc, hiện tại: {name}',
  'web.settings.team': 'Nhóm',
  'web.team.none': 'Bạn chưa ở trong nhóm nào.',
  'web.team.noneHint':
    'Nhóm dùng chung bảng thuật ngữ và Ngữ cảnh AI với mọi người trong nhóm. Lịch sử, cuộc họp và điểm vẫn là của riêng bạn.',
  'web.team.yourTeams': 'Nhóm của bạn',
  'web.team.open': 'Mở',
  'web.team.openTeam': 'Mở {name}',
  'web.team.create': 'Tạo nhóm',
  'web.team.nameLabel': 'Tên nhóm',
  'web.team.createSubmit': 'Tạo',
  'web.team.cancel': 'Huỷ',
  'web.team.createRefused':
    'Bạn chỉ tham gia được tối đa {max} nhóm. Rời một nhóm để tạo nhóm mới.',
  'web.team.roleOwner': 'Chủ nhóm',
  'web.team.roleAdmin': 'Quản trị viên',
  'web.team.roleMember': 'Thành viên',
  'web.team.members': 'Thành viên',
  'web.team.you': 'Bạn',
  'web.team.unnamed': 'Thành viên chưa đặt tên',
  'web.team.roleLabel': 'Vai trò',
  'web.team.remove': 'Gỡ khỏi nhóm',
  'web.team.removeConfirmTitle': 'Gỡ {name} khỏi nhóm?',
  'web.team.removeConfirmBody':
    'Người này mất quyền dùng bảng thuật ngữ và Ngữ cảnh AI của nhóm ngay lập tức. Những gì họ đã tạo vẫn ở lại trong nhóm.',
  'web.team.inviteEmail': 'Địa chỉ email',
  'web.team.inviteSubmit': 'Mời',
  'web.team.invitePending': 'Đang chờ nhận lời',
  'web.team.inviteExpired': 'Đã hết hạn',
  'web.team.inviteRevoke': 'Thu hồi lời mời',
  'web.team.inviteNote':
    'Liên kết mời chỉ dùng được một lần và hết hạn sau 7 ngày. Muốn gửi lại, bạn thu hồi lời mời này rồi mời lại.',
  'web.team.inviteRefused':
    'Không mời được địa chỉ này. Có thể người đó đã ở trong nhóm, vừa được mời, hoặc nhóm đã đủ người.',
  'web.team.inviteForbidden': 'Chỉ chủ nhóm mới mời được quản trị viên.',
  'web.team.inviteTooMany': 'Bạn vừa gửi quá nhiều lời mời. Bạn thử lại sau nhé.',
  'web.team.rename': 'Tên nhóm',
  'web.team.renameSubmit': 'Lưu tên',
  'web.team.delete': 'Xoá nhóm',
  'web.team.deleteConfirmTitle': 'Xoá {name}?',
  'web.team.deleteConfirmBody':
    'Thao tác này xoá bảng thuật ngữ và Ngữ cảnh AI của nhóm với mọi thành viên. Nhập tên nhóm để xác nhận.',
  'web.team.leave': 'Rời nhóm',
  'web.team.leaveConfirmTitle': 'Rời {name}?',
  'web.team.leaveConfirmBody':
    'Bạn sẽ không dùng được bảng thuật ngữ và Ngữ cảnh AI của nhóm nữa. Những gì bạn đã tạo vẫn ở lại trong nhóm.',
  'web.team.loadFailed': 'Chưa tải được nhóm này. Bạn thử lại nhé.',
  'web.team.retry': 'Thử lại',
  'web.team.actionFailed': 'Chưa thực hiện được. Bạn thử lại nhé.',
  'web.team.tabDescriptionPersonal':
    'Tạo nhóm hoặc mở nhóm bạn đang tham gia. Nhóm dùng chung bảng thuật ngữ và Ngữ cảnh AI.',
  'web.team.tabDescriptionTeam': 'Quản lý nhóm này: thành viên, lời mời và tên nhóm.',
  'web.team.headerSubline': '{role} · {count} / {max} thành viên',
  'web.team.memberCount': '{count} thành viên',
  'web.team.memberCountOne': '1 thành viên',
  'web.team.inviteHeading': 'Mời thành viên',
  'web.team.invitePendingUntil': 'Đang chờ · hết hạn {date}',
  'web.team.nameHeading': 'Tên nhóm',
  'web.team.dangerZone': 'Vùng nguy hiểm',
  'web.team.deleteRowLabel': 'Xoá nhóm này',
  'web.team.deleteRowNote':
    'Mọi thành viên sẽ mất bảng thuật ngữ và Ngữ cảnh AI của nhóm. Không hoàn tác được.',
  'web.team.leaveRowLabel': 'Rời nhóm này',
  'web.team.leaveRowNote':
    'Bạn sẽ không dùng được bảng thuật ngữ và Ngữ cảnh AI của nhóm cho tới khi có người mời lại.',
  'web.team.createdToast': 'Đã tạo {name}',
  'web.team.createdHint': 'Mời mọi người để dùng chung bảng thuật ngữ và Ngữ cảnh AI.',
  'web.team.leftToast': 'Bạn đã rời {name}',
  'web.team.deletedToast': 'Đã xoá {name}',

  // ---- mobile.conference: trang cuộc họp và màn hình họp của ứng dụng React Native ----
  'mobile.conference.ongoingTitle': 'Đang trong cuộc họp',
  'mobile.conference.ongoingBody': 'Micro vẫn bật khi Chatofy chạy nền. Camera sẽ tắt.',
  // ---- mobile.conference: lỗi và trạng thái ngoại lệ ----
  'mobile.conference.permissionDeniedHint':
    'Bạn mở Cài đặt, cho phép ứng dụng dùng camera và micro, rồi thử lại nhé.',
  'mobile.conference.notAuthenticated': 'Bạn đăng nhập để vào cuộc họp nhé.',
  // ---- mobile.conference: giao diện dịch (phụ đề, bản chép lời, ngôn ngữ) ----
  'mobile.conference.showTranscript': 'Hiện bản chép lời',
  'mobile.conference.hideTranscript': 'Ẩn bản chép lời',
  'mobile.conference.transcriptEmpty': 'Chưa ai nói gì.',
  // ---- mobile.conference: in-meeting chat (translated per recipient) ----
  'mobile.conference.showChat': 'Hiện tin nhắn',
  'mobile.conference.hideChat': 'Ẩn tin nhắn',
  'mobile.auth.fillAllFields': 'Điền đủ các ô.',
  'mobile.auth.nameTooLong': 'Tên này dài quá.',
  'mobile.auth.invalidEmail': 'Nhập email hợp lệ.',
  'mobile.auth.passwordTooLong': 'Mật khẩu này dài quá.',
  'mobile.translate.micDenied':
    'Chatofy cần micro để dịch. Bạn cho phép trong Cài đặt rồi thử lại nhé.',
  'mobile.translate.micInUse': 'Cuộc họp đang dùng micro. Bạn rời cuộc họp rồi bắt đầu dịch nhé.',
  'mobile.auth.missingFields': 'Nhập email và mật khẩu.',
  'mobile.settings.audio.description': 'Điện thoại xử lý micro của bạn ra sao trước khi dịch.',
  'mobile.settings.audio.lockedHint': 'Điện thoại bật hoặc tắt mục này cùng với khử vọng.',
  'mobile.settings.translationDescription':
    'Thiết lập sẵn cho mỗi cuộc trò chuyện mới, và cách điện thoại xử lý micro của bạn.',
  'mobile.settings.accountDescription':
    'Ảnh đại diện, tên, email, mật khẩu và đăng nhập trên điện thoại này.',

  // ---- mobile.home ----
  'mobile.nav.home': 'Trang chủ',
  'mobile.home.greetingMorning': 'Chào buổi sáng',
  'mobile.home.greetingAfternoon': 'Chào buổi chiều',
  'mobile.home.greetingEvening': 'Chào buổi tối',
  'mobile.home.startTitle': 'Bắt đầu',
  'mobile.home.meetingHint': 'Gọi video, mỗi người nghe bằng ngôn ngữ của mình.',
  'mobile.home.libraryHint': 'Đọc lại các hội thoại và biên bản đã lưu.',
  'mobile.home.recentTitle': 'Gần đây',
  'mobile.home.seeAll': 'Xem tất cả',
  'mobile.home.recentEmpty': 'Hội thoại sẽ hiện ở đây sau khi bạn kết thúc một cuộc.',
  'mobile.translate.modeLabel': 'Chế độ trò chuyện',
  'mobile.home.oneWayHint': 'Một người nói, người kia đọc và nghe bản dịch.',
  'mobile.home.twoWayHint':
    'Hai người nói luân phiên trên một điện thoại, bằng tiếng Việt và tiếng Anh.',
  'mobile.history.share': 'Chia sẻ bản chép lời',
  'mobile.history.shareFailed': 'Chưa chia sẻ được bản chép lời. Bạn thử lại nhé.',
  'mobile.history.recordingLoadFailed': 'Chưa tải được bản ghi âm. Bạn bấm phát để thử lại nhé.',
  'mobile.history.recordingUnplayable': 'Bản ghi âm này không phát được trên điện thoại này.',
  'mobile.settings.signOutPhoneTitle': 'Đăng xuất khỏi điện thoại này?',
  'mobile.settings.signOutHint':
    'Chỉ đăng xuất trên điện thoại này. Các thiết bị khác vẫn đăng nhập đến khi phiên của chúng hết hạn.',
  'mobile.settings.changePasswordHint':
    'Các thiết bị khác sẽ bị đăng xuất, và phiên dịch hay cuộc họp đang mở sẽ đóng lại. Điện thoại này vẫn đăng nhập.',
  'mobile.settings.avatarHint': 'Hiện cạnh tên bạn. Ảnh vuông là đẹp nhất; ảnh được cắt vào giữa.',
  'mobile.settings.photoUnavailable': 'Cần bản app mới nhất để chọn ảnh.',
  'mobile.settings.version': 'Phiên bản {version}',
  'mobile.billing.qrShare': 'Chia sẻ mã',
  'mobile.team.inviteLink': 'Liên kết mời',
  'mobile.team.pasteInviteHint':
    'Nhận được lời mời qua email? Dán liên kết vào đây để mở trong ứng dụng.',
  'mobile.team.openInvite': 'Mở lời mời',
  'mobile.conference.scanQr': 'Quét mã QR',
  'mobile.conference.scanHint': 'Hướng camera vào mã QR của cuộc họp trên màn hình khác.',
  'mobile.conference.scanDenied': 'Hãy cho phép dùng camera để quét mã, hoặc nhập mã cuộc họp.',
  'mobile.conference.scanUnavailable':
    'Cần bản app mới nhất để quét mã. Bạn có thể nhập mã cuộc họp.',
  'mobile.conference.shareInvite': 'Chia sẻ liên kết mời',
  'mobile.minutes.share': 'Chia sẻ',
  'mobile.conference.tapToFocus': 'chạm để phóng to',

  // ---- web.glossary ----
  'web.glossary.title': 'Bảng thuật ngữ',
  'web.glossary.new': 'Bảng thuật ngữ mới',
  'web.glossary.loadFailed': 'Chưa tải được bảng thuật ngữ. Bạn kiểm tra kết nối rồi thử lại nhé.',
  'web.glossary.emptyTitle': 'Chưa có bảng thuật ngữ nào',
  'web.glossary.emptyList':
    'Bảng thuật ngữ giúp tên riêng và thuật ngữ của bạn được dịch đúng ý. Bấm “Bảng thuật ngữ mới” để tạo.',
  'web.glossary.termCount': '{count} thuật ngữ',
  'web.glossary.badgeInactive': 'Tắt',
  'web.glossary.delete': 'Xoá',
  'web.glossary.viewOnly': 'Chỉ xem',
  'web.glossary.nameLabel': 'Tên',
  'web.glossary.descriptionLabel': 'Mô tả',
  'web.glossary.sourceLangLabel': 'Ngôn ngữ gốc',
  'web.glossary.createFailed': 'Chưa tạo được bảng thuật ngữ. Bạn thử lại nhé.',
  'web.glossary.creating': 'Đang tạo…',
  'web.glossary.create': 'Tạo',
  'web.glossary.cancel': 'Huỷ',
  'web.glossary.originalLabel': 'Từ gốc',
  'web.glossary.translationLabel': 'Bản dịch',
  'web.glossary.targetLangLabel': 'Ngôn ngữ dịch',
  'web.glossary.notesLabel': 'Ghi chú',
  'web.glossary.notesPlaceholder': 'Thêm ghi chú (không bắt buộc)',
  'web.glossary.addTermFailed': 'Chưa thêm được thuật ngữ. Bạn thử lại nhé.',
  'web.glossary.adding': 'Đang thêm…',
  'web.glossary.addTerm': 'Thêm thuật ngữ',
  'web.glossary.filterTerms': 'Lọc thuật ngữ…',
  'web.glossary.loadTermsFailed': 'Chưa tải được thuật ngữ. Bạn thử lại nhé.',
  'web.glossary.noTermsMatch': 'Không có thuật ngữ nào khớp.',
  'web.glossary.noTerms': 'Chưa có thuật ngữ nào.',
  'web.glossary.selectGlossary': 'Chọn bảng thuật ngữ để xem danh sách thuật ngữ.',
  'web.glossary.termsHeading': 'Thuật ngữ',
  'web.glossary.createTitle': 'Bảng thuật ngữ mới',
  'web.glossary.createDescription': 'Đặt tên theo nội dung bảng. Bạn sẽ thêm thuật ngữ ở bước sau.',
  'web.glossary.created': 'Đã tạo bảng thuật ngữ “{name}”',
  'web.glossary.deleted': 'Đã xoá bảng thuật ngữ “{name}”',
  'web.glossary.deleting': 'Đang xoá…',
  'web.glossary.deleteFailed': 'Chưa xoá được bảng thuật ngữ, bảng vẫn còn đây. Bạn thử lại nhé.',
  'web.glossary.deleteConsequence':
    'Mọi thuật ngữ trong bảng cũng bị xoá, và Chatofy sẽ không còn dùng khi dịch. Thao tác này không hoàn tác được.',
  'web.glossary.activeLabel': 'Dùng khi dịch',
  'web.glossary.turnedOn': 'Từ giờ dùng “{name}” khi dịch',
  'web.glossary.turnedOff': 'Đã ngừng dùng “{name}” khi dịch',
  'web.glossary.toggleFailed': 'Chưa đổi được “{name}”. Bạn thử lại nhé.',
  'web.glossary.back': 'Tất cả bảng thuật ngữ',
  'web.glossary.editTerm': 'Sửa',
  'web.glossary.editTermNamed': 'Sửa {term}',
  'web.glossary.editTermTitle': 'Sửa thuật ngữ',
  'web.glossary.termDescription': 'Từ gốc là từ được nói ra. Bản dịch là cách bạn muốn dịch từ đó.',
  'web.glossary.save': 'Lưu',
  'web.glossary.saving': 'Đang lưu…',
  'web.glossary.updateTermFailed': 'Chưa lưu được thuật ngữ. Bạn thử lại nhé.',
  'web.glossary.translatesTo': 'dịch thành',
  'web.glossary.termAdded': 'Đã thêm “{term}”',
  'web.glossary.termUpdated': 'Đã lưu “{term}”',
  'web.glossary.termDeleted': 'Đã xoá “{term}”',
  'web.glossary.termDeleteFailed': 'Chưa xoá được thuật ngữ. Bạn thử lại nhé.',
  'web.glossary.oldTermKept': 'Đã lưu “{term}” mới, nhưng bản cũ vẫn còn trong danh sách.',
  // ---- extension ----
  'extension.manifest.name': 'Chatofy: dịch cuộc gọi',
  'extension.manifest.description':
    'Dịch cuộc gọi ngay trên trình duyệt, cả hai chiều: lời người khác và lời bạn.',
  'extension.manifest.toggleCommand': 'Bật hoặc tắt Chatofy trong thẻ cuộc gọi này',
  'extension.menu.start': 'Chatofy: bắt đầu dịch',
  'extension.menu.stop': 'Chatofy: dừng dịch',

  'extension.consent.title': 'Trước khi bắt đầu',
  'extension.consent.recordsAudio': 'Chatofy sẽ ghi âm cuộc gọi.',
  'extension.consent.whereAudioGoes':
    'Chatofy gửi mọi lời nói trong thẻ này tới máy chủ Chatofy để chuyển thành chữ rồi dịch. Nếu bạn bật “Dịch lời bạn vào cuộc gọi”, Chatofy gửi cả tiếng từ micro của bạn. Ứng dụng của những người khác không báo cho họ biết là Chatofy đang ghi âm, nên bạn hãy báo cho họ.',
  'extension.consent.loudspeaker':
    'Nếu bản dịch phát ra loa ngoài, micro của bạn sẽ thu lại và cả cuộc gọi đều nghe thấy.',
  'extension.consent.acknowledge': 'Tôi đã hiểu',

  'extension.capture.start': 'Bắt đầu',
  'extension.capture.stop': 'Dừng',

  'extension.signIn.intro': 'Bạn cần đăng nhập tài khoản Chatofy để bắt đầu dịch.',
  'extension.signIn.openWeb': 'Đăng nhập trên web',
  'extension.signIn.waiting': 'Bạn đăng nhập ở thẻ vừa mở là dùng được.',
  'extension.signIn.reopen': 'Mở lại thẻ',
  'extension.signIn.cancel': 'Huỷ',

  'web.extensionConnect.title': 'Kết nối tiện ích',
  'web.extensionConnect.signedInAs': 'Đang đăng nhập: {email}',
  'web.extensionConnect.body': 'Tiện ích Chatofy sẽ dùng tài khoản này để dịch cuộc gọi.',
  'web.extensionConnect.connect': 'Kết nối',
  'web.extensionConnect.connecting': 'Đang kết nối…',
  'web.extensionConnect.otherAccount': 'Dùng tài khoản khác',
  'web.extensionConnect.doneTitle': 'Đã kết nối tiện ích',
  'web.extensionConnect.doneBody': 'Bạn có thể đóng thẻ này và bắt đầu dịch từ tiện ích.',
  'web.extensionConnect.missingChallenge':
    'Trang này chỉ mở được từ tiện ích Chatofy. Bạn bấm biểu tượng Chatofy trên trình duyệt, rồi bấm “Đăng nhập trên web”.',
  'web.extensionConnect.extensionUnreachable':
    'Chưa kết nối được với tiện ích Chatofy. Bạn cài bản 0.3.0 trở lên, rồi đăng nhập lại từ tiện ích.',
  'web.extensionConnect.getExtension': 'Tải tiện ích',
  'web.extensionConnect.expired':
    'Liên kết đăng nhập này đã hết hạn. Bạn bấm “Đăng nhập trên web” trong tiện ích lần nữa.',
  'web.extensionConnect.failed': 'Chưa kết nối được tiện ích. Bạn thử lại nhé.',
  'web.extensionConnect.reauthTitle': 'Xác nhận là bạn',
  'web.extensionConnect.reauthBody': 'Bạn đăng nhập đã lâu. Nhập lại mật khẩu để kết nối tiện ích.',
  'web.extensionConnect.reauthGoogle': 'Nếu bạn đăng nhập bằng Google, chọn “Tiếp tục với Google”.',
  'web.extensionConnect.reauthSubmit': 'Xác nhận và kết nối',
  'web.extensionConnect.reauthGoogleRefused':
    'Không xác nhận được bằng tài khoản Google này. Nếu email này đã có mật khẩu, bạn nhập mật khẩu ở trên nhé.',
  'web.extensionConnect.reauthUnavailable':
    'Hiện chưa đăng nhập được. Lỗi ở phía chúng tôi, không phải do tài khoản của bạn. Bạn thử lại sau ít phút, hoặc nhập mật khẩu ở trên.',
  'web.extensionConnect.accountChanged':
    'Bạn đang đăng nhập bằng {email}, không phải {previous}. Kết nối sẽ dùng tài khoản {email}.',

  'extension.languagePair.label': 'Ngôn ngữ',
  'extension.languagePair.me': 'Bạn nói',
  'extension.languagePair.other': 'Người kia nói',
  'extension.languagePair.swapSpeakers': 'Đổi lại: bạn nói {me}, người kia nói {other}',
  'extension.languagePair.swapUnavailable':
    'Đổi lại: không dùng được khi người kia là Tự nhận diện',
  'extension.languagePair.summary': 'Bạn nói {me}, người kia nói {other}',
  'extension.languagePair.directions': 'Chiều dịch',
  'extension.languagePair.inbound': 'Họ nói {from} → bạn đọc {to}',
  'extension.languagePair.outboundOn': 'Bạn nói {from} → họ nghe {to}',
  'extension.languagePair.outboundOff': 'Bạn nói {from} → không dịch (đang tắt)',
  'extension.languagePair.either': '{first} hoặc {second}',

  'extension.settings.context': 'Ngữ cảnh AI',
  'extension.settings.noContext': 'Không dùng ngữ cảnh',
  'extension.settings.voice': 'Giọng đọc',
  'extension.settings.voiceFemale': 'Nữ',
  'extension.settings.voiceMale': 'Nam',
  'extension.settings.outbound': 'Dịch lời bạn vào cuộc gọi',
  'extension.settings.microphoneNeeded':
    'Chrome chưa cho Chatofy dùng micro. Khi chưa có micro, Chatofy không dịch được lời bạn nói.',
  'extension.settings.allowMicrophone': 'Cho dùng micro',
  'extension.settings.audioProcessing': 'Xử lý âm thanh',
  'extension.settings.echoCancellationDetail': 'Lọc tiếng cuộc gọi lọt vào micro của bạn.',
  'extension.settings.noiseSuppressionDetail': 'Lọc bớt tiếng ồn nền đều đều khỏi micro.',
  'extension.settings.autoGainControlDetail': 'Giữ âm lượng micro đều khi bạn nói.',
  'extension.settings.appearance': 'Giao diện',
  'extension.settings.enableOnMeetings': 'Bật Chatofy trên trang cuộc gọi',
  'extension.settings.zoomDetail': 'Chỉ bản web, không phải ứng dụng máy tính',
  'extension.settings.facebookDetail': 'Messenger và cuộc gọi nhóm',
  'extension.settings.signedIn': 'Đã đăng nhập',

  'extension.credits.loading': 'Đang tải…',
  'extension.credits.plan': 'Gói {plan}',
  'extension.credits.signInToSee': 'Đăng nhập để xem số điểm của bạn',
  'extension.credits.loadFailed': 'Chưa tải được số điểm của bạn. Bạn thử lại nhé.',
  'extension.credits.usageLoadFailed': 'Chưa tải được biến động điểm. Bạn thử lại nhé.',
  'extension.credits.exhausted':
    'Bạn đã hết điểm nên Chatofy dừng dịch. Tháng sau bạn lại có điểm miễn phí.',

  'extension.update.available': 'Đã có bản {version}',
  'extension.update.howTo': 'Xem cách cập nhật',
  'extension.update.reload': 'Khởi động lại Chatofy',
  'extension.update.install': 'Cập nhật',
  'extension.update.pageTitle': 'Cập nhật Chatofy',
  'extension.update.pageIntro':
    'Chatofy tự chép bản mới vào thư mục của mình rồi khởi động lại. Bạn vẫn đăng nhập, cài đặt cũng giữ nguyên.',
  'extension.update.installedVersion': 'Bạn đang dùng bản {version}.',
  'extension.update.firstRunTitle': 'Lần đầu, bạn chọn thư mục của Chatofy',
  'extension.update.firstRunWhich':
    'Đó là thư mục bạn đã thêm ở chrome://extensions bằng nút “Tải tiện ích đã giải nén”. Thư mục thường tên là chatofy-extension, ngay bên trong có tệp manifest.json.',
  'extension.update.firstRunFind':
    'Không nhớ thư mục ở đâu? Ở trang Tiện ích, bạn bấm “Chi tiết” trên Chatofy rồi xem đường dẫn ở mục “Nguồn”.',
  'extension.update.firstRunWhy':
    'Chatofy không tự tìm được thư mục này nên cần bạn chỉ một lần. Lần sau, bạn chỉ cần bấm “Cập nhật ngay”.',
  'extension.update.firstRunPrompt':
    'Sau đó Chrome sẽ hỏi có cho Chatofy sửa tệp trong thư mục này không. Bạn cứ cho phép: Chatofy chỉ chép bản mới vào đúng thư mục đó, chọn nhầm thì cũng không tệp nào bị đổi.',
  'extension.update.openExtensions': 'Mở trang Tiện ích',
  'extension.update.chooseFolder': 'Chọn thư mục',
  'extension.update.savedFolder': 'Chatofy sẽ cập nhật thư mục “{folder}”.',
  'extension.update.savedFolderAsk':
    'Chrome sẽ hỏi lại quyền sửa thư mục này. Nếu có lựa chọn “Cho phép mỗi lần truy cập”, bạn chọn nó để lần sau khỏi phải hỏi.',
  'extension.update.installNow': 'Cập nhật ngay',
  'extension.update.chooseOtherFolder': 'Chọn thư mục khác',
  'extension.update.progressLabel': 'Tiến độ cập nhật',
  'extension.update.progressStep': 'Bước {step}/{total}',
  'extension.update.choosing': 'Chọn thư mục trong cửa sổ vừa mở…',
  'extension.update.checking': 'Đang kiểm tra thư mục…',
  'extension.update.downloading': 'Đang tải bản mới…',
  'extension.update.installing': 'Đang cài bản {version}…',
  'extension.update.restarting': 'Đã cập nhật lên bản {version}. Chatofy đang khởi động lại…',
  'extension.update.notesTitle': 'Có gì mới ở bản {version}',
  'extension.update.errorUnsupported': 'Trình duyệt này không cho Chatofy sửa thư mục của mình.',
  'extension.update.errorPermission': 'Chrome chưa cho Chatofy sửa thư mục đó.',
  'extension.update.errorWrongFolder':
    'Đây không phải thư mục Chrome đang chạy Chatofy, nên chưa có gì thay đổi.',
  'extension.update.errorOtherCopy':
    'Thư mục này chứa bản {folderVersion}, không phải bản {version} mà Chrome đang chạy.',
  'extension.update.errorNoPackage':
    'Chưa tìm thấy gói cài của bản mới, bạn cập nhật thủ công nhé.',
  'extension.update.upToDate': 'Bạn đang dùng bản mới nhất.',
  'extension.update.errorDownload': 'Chưa tải được bản mới, thư mục vẫn giữ nguyên.',
  'extension.update.errorBadPackage':
    'Tệp vừa tải không phải bản cập nhật Chatofy cài được, thư mục vẫn giữ nguyên.',
  'extension.update.errorWrite': 'Chưa ghi được hết tệp mới, nên thư mục đang lẫn tệp cũ và mới.',
  'extension.update.actionChooseAgain': 'Chọn lại thư mục',
  'extension.update.actionManual': 'Cập nhật thủ công',
  'extension.page.welcome': 'Chào mừng',
  'extension.page.settings': 'Cài đặt',
  'extension.page.update': 'Cập nhật',
  'extension.page.microphone': 'Micro',
  'extension.page.version': 'Bản {version}',
  'extension.page.updateNew': 'Có bản mới',
  'extension.page.updateCurrent': 'Bản đang dùng',
  'extension.page.updateFromTo': 'Từ bản {from} lên bản {to}',
  'extension.page.tryAgain': 'Thử lại',
  'extension.welcome.pageTitle': 'Chào mừng bạn đến với Chatofy',
  'extension.welcome.stepCount': 'Bước {step}/{total}',
  'extension.welcome.progress': 'Tiến độ thiết lập',
  'extension.welcome.required': 'Bắt buộc',
  'extension.welcome.optional': 'Tuỳ chọn',
  'extension.welcome.back': 'Quay lại',
  'extension.welcome.continue': 'Tiếp tục',
  'extension.welcome.skip': 'Bỏ qua',
  'extension.welcome.signInTitle': 'Đăng nhập Chatofy',
  'extension.welcome.signedIn': 'Bạn đã đăng nhập.',
  'extension.welcome.microphoneTitle': 'Dịch cả lời bạn nói?',
  'extension.welcome.microphoneBody':
    'Muốn dịch lời bạn nói vào cuộc gọi thì Chatofy cần dùng micro. Nếu chỉ cần hiểu người khác nói gì, bạn bỏ qua bước này.',
  'extension.welcome.microphoneAllowed': 'Đã cho phép dùng micro. Chatofy dịch được lời bạn nói.',
  'extension.welcome.microphoneLater': 'Bạn có thể cho phép sau trong Cài đặt.',
  'extension.welcome.defaultsTitle': 'Chọn ngôn ngữ bạn hay dùng',
  'extension.welcome.meQuestion': 'Bạn nói tiếng gì?',
  'extension.welcome.otherQuestion': 'Người bạn hay gọi nói tiếng gì?',
  'extension.welcome.defaultsBody':
    'Cuộc gọi nào cũng bắt đầu với lựa chọn này. Bạn đổi được ngay trong cuộc gọi hoặc trong Cài đặt.',
  'extension.welcome.finish': 'Hoàn tất',
  'extension.welcome.doneTitle': 'Thiết lập xong rồi',
  'extension.welcome.doneBody':
    'Bạn mở cuộc gọi rồi bấm biểu tượng Chatofy trên thanh công cụ để bắt đầu dịch. Chưa thấy biểu tượng? Bấm hình mảnh ghép rồi ghim Chatofy.',
  'extension.welcome.openMeeting': 'Mở {name}',
  'extension.welcome.openSettings': 'Mở Cài đặt',
  'extension.options.pageTitle': 'Cài đặt Chatofy',
  'extension.options.sections': 'Các mục cài đặt',
  'extension.options.translation': 'Dịch',
  'extension.options.audio': 'Âm thanh',
  'extension.options.sites': 'Trang cuộc gọi',
  'extension.options.account': 'Tài khoản và điểm',
  'extension.options.about': 'Giới thiệu và cập nhật',
  'extension.options.noContexts': 'Bạn chưa có Ngữ cảnh AI nào.',
  'extension.options.contextsSignIn': 'Đăng nhập để chọn Ngữ cảnh AI.',
  'extension.options.checking': 'Đang kiểm tra bản mới…',
  'extension.options.noUpdate': 'Chưa có bản mới hơn.',

  'extension.status.offOn': 'Chatofy đang tắt trên {site}.',
  'extension.status.noTab': 'Chưa có thẻ cuộc gọi nào để dịch.',
  'extension.status.capturingForYou': 'Đang dịch cuộc gọi này. Lời bạn nói chỉ dịch cho riêng bạn.',
  'extension.status.capturingIntoMeeting': 'Đang dịch hai chiều: lời người khác và lời bạn.',
  'extension.status.capturingElsewhere': 'Đang dịch cuộc gọi ở thẻ khác.',
  'extension.status.capturingElsewhereForYou':
    'Đang dịch cuộc gọi ở thẻ khác. Lời bạn nói chỉ dịch cho riêng bạn.',
  'extension.status.meetingAudioError': 'Âm thanh cuộc gọi: {error}',
  'extension.status.microphoneError': 'Micro của bạn: {error}',
  'extension.popup.chipReady': 'Sẵn sàng',
  'extension.popup.chipTranslating': 'Đang dịch',
  'extension.popup.chipNotOnCall': 'Không phải cuộc gọi',
  'extension.popup.chipOff': 'Đang tắt',
  'extension.popup.start': 'Bắt đầu dịch',
  'extension.popup.stop': 'Dừng',
  'extension.popup.showPanel': 'Hiện khung dịch',
  'extension.popup.goToCall': 'Về thẻ cuộc gọi',
  'extension.popup.openCallTitle': 'Mở cuộc gọi để bắt đầu',
  'extension.popup.openCallBody': 'Chatofy chạy trên những trang sau.',
  'extension.popup.openPlatform': 'Mở',
  'extension.popup.openPlatformLabel': 'Mở {name}',
  'extension.popup.siteOffBody': 'Bật lại trong Cài đặt.',
  'extension.popup.openSiteSettings': 'Mở Cài đặt',
  'extension.popup.setupRemaining': 'Trước khi bắt đầu, bạn cần {step}.',
  'extension.popup.setupStepNotice': 'đọc lưu ý về ghi âm',
  'extension.popup.setupStepSignIn': 'đăng nhập',
  'extension.popup.continueSetup': 'Tiếp tục thiết lập',
  'extension.popup.continueSetupHint': 'Mở lại trang Chào mừng ở đúng bước còn thiếu.',
  'extension.popup.creditsLeft': 'Còn {credits}',
  'extension.popup.creditsUnavailable': 'Chưa tải được điểm',
  'extension.popup.settings': 'Cài đặt',
  'extension.popup.zoomDesktop':
    'Trang này mở ứng dụng Zoom trên máy tính, mà Chatofy không nghe được ứng dụng đó. Bạn chọn “Join from your browser”.',
  'extension.popup.roomPairRestored': 'Dùng lại ngôn ngữ đã chọn cho cuộc gọi này.',
  'extension.popup.roomPairRemembered': 'Đã nhớ cho cuộc gọi này, chỉ trên máy này.',
  'extension.popup.allowMicrophone': 'Cho phép',
  'extension.popup.microphoneNeeded': 'Chrome chưa cho dùng micro.',

  'extension.support.noTab': 'Bạn mở thẻ cuộc gọi trước nhé.',
  'extension.support.notMeeting': 'Thẻ này không phải trang cuộc gọi.',
  'extension.support.zoomDesktop':
    'Đây có vẻ là Zoom nhưng không phải bản web. Ứng dụng Zoom trên máy tính không phải thẻ trình duyệt, nên Chatofy không nghe được âm thanh. Bạn chọn “Join from your browser”.',

  'extension.error.unreachable':
    'Chưa kết nối được tới {origin}. Bạn kiểm tra kết nối rồi thử lại nhé.',
  'extension.error.signInFirst': 'Bạn đăng nhập Chatofy trước nhé',
  'extension.error.readNoticeFirst':
    'Bạn đọc lưu ý về ghi âm trước khi bắt đầu nhé. Lưu ý đã mở ở một thẻ khác.',
  'extension.error.tabClosed':
    'Thẻ cuộc gọi đã tải lại hoặc đã đóng. Bạn bật lại Chatofy trên thẻ đó nhé.',
  'extension.error.microphoneFailed': 'Chưa dịch được lời bạn nói. Bạn thử lại nhé.',
  'extension.error.tabCaptureFailed': 'Chưa dịch được cuộc gọi này. Bạn thử lại nhé.',
  'extension.error.preparePageFailed': 'Chưa thiết lập được micro trên trang này. Bạn thử lại nhé.',
  'extension.error.relayTabLost':
    'Lời bạn nói không vào được cuộc gọi nữa. Bạn quay lại thẻ cuộc gọi rồi bật lại Chatofy nhé.',
  'extension.error.relayTabUnreachable':
    'Lời bạn nói không vào được cuộc gọi nữa. Bạn tải lại thẻ cuộc gọi rồi bật lại Chatofy nhé.',
  'extension.error.contextsSignIn': 'Đăng nhập để dùng Ngữ cảnh AI',
  'extension.error.contextsLoadFailed': 'Chưa tải được Ngữ cảnh AI của bạn. Bạn thử lại nhé.',
  'extension.error.microphoneBlocked':
    'Chrome chưa cho Chatofy dùng micro. Bạn bấm “{popupAllow}” trong cửa sổ Chatofy khi đang ở thẻ cuộc gọi, hoặc bấm “{action}” trong phần cài đặt của tiện ích, ở mục “{translation}” nhé.',

  'extension.microphone.pageTitle': 'Chatofy: quyền dùng micro',
  'extension.microphone.title': 'Quyền dùng micro',
  'extension.microphone.whyBefore': 'Có micro, Chatofy mới dịch được ',
  'extension.microphone.whyEmphasis': 'lời bạn nói',
  'extension.microphone.whyAfter': ' vào cuộc gọi. Dịch lời người khác thì không cần micro.',
  'extension.microphone.askOnce':
    'Chrome chỉ hỏi một lần rồi nhớ lựa chọn của bạn cho mọi cuộc gọi. Micro chỉ bật khi Chatofy đang dịch.',
  'extension.microphone.granted':
    'Đã cho phép dùng micro. Bạn có thể đóng thẻ này và bắt đầu dịch.',
  'extension.microphone.refused': 'Chrome đã chặn micro.',
  'extension.microphone.openFailed': 'Chưa mở được micro. Bạn thử lại nhé.',
  'extension.microphone.notFound': 'Không tìm thấy micro. Bạn cắm micro vào rồi thử lại nhé.',
  'extension.microphone.inUse':
    'Chưa khởi động được micro. Bạn đóng ứng dụng khác đang dùng micro rồi thử lại nhé.',
  'extension.microphone.alreadyGranted': 'Chatofy đã có quyền dùng micro. Bạn có thể đóng thẻ này.',
  'extension.microphone.recoverBefore':
    'Chrome nhớ lần trước bạn đã từ chối nên sẽ không hỏi lại. Bạn mở ',
  'extension.microphone.recoverAfter':
    ' ở thẻ mới, tìm Chatofy trong danh sách bị chặn rồi xoá đi. Sau đó tải lại trang này.',

  'extension.overlay.capturingIndicator': 'Chatofy đang ghi âm cuộc gọi này',
  'extension.overlay.collapse': 'Thu gọn',
  'extension.overlay.collapseLabel': 'Thu gọn Chatofy',
  'extension.overlay.voice': 'Giọng đọc',
  'extension.overlay.voiceFemale': 'Giọng nữ',
  'extension.overlay.pillLive': 'Chatofy đang ghi âm cuộc gọi này. Mở ra để dừng',
  'extension.overlay.pillIdle': 'Mở Chatofy',
  'extension.overlay.firstTimeShortcut':
    'Lần đầu trên thẻ này: bấm biểu tượng Chatofy trên thanh công cụ, hoặc nhấn {shortcut}.',
  'extension.overlay.firstTimeMenu':
    'Lần đầu trên thẻ này: bấm biểu tượng Chatofy trên thanh công cụ, hoặc nhấp chuột phải → Chatofy.',
  'extension.overlay.listening': 'Đang nghe…',
  'extension.overlay.notCapturing': 'Chưa dịch',
  'extension.overlay.signInPrompt': 'Đăng nhập để dịch cuộc gọi này',
  'extension.overlay.you': 'Bạn',
  'extension.overlay.outboundSending': 'Đang dịch lời bạn nói vào cuộc gọi.',
  'extension.overlay.outboundMuted':
    'Bạn đang tắt micro trong cuộc gọi, nên Chatofy không nghe và không dịch lời bạn nói.',
  'extension.overlay.outboundUnpatchedShortcut':
    'Hiện lời bạn nói chỉ dịch cho riêng bạn. Muốn người khác nghe được bản dịch, bạn tải lại trang này và vào lại cuộc gọi nếu bị thoát ra. Sau đó nhấn {shortcut} để bật lại.',
  'extension.overlay.outboundUnpatchedMenu':
    'Hiện lời bạn nói chỉ dịch cho riêng bạn. Muốn người khác nghe được bản dịch, bạn tải lại trang này và vào lại cuộc gọi nếu bị thoát ra. Sau đó nhấp chuột phải → Chatofy để bật lại.',
  'extension.overlay.outboundForYou':
    'Lời bạn nói chỉ dịch cho riêng bạn. Người khác vẫn nghe giọng thật của bạn.',
  'extension.overlay.capturing': 'Đang ghi âm',
  'extension.overlay.capturingFor': 'Đang ghi âm · {elapsed}',
  'extension.overlay.them': 'Họ',
  'extension.overlay.directionThem': 'Họ: {from} → {to}',
  'extension.overlay.directionMe': 'Bạn: {from} → {to}',
  'extension.overlay.directionMeOff': 'Bạn: không dịch',
  'extension.overlay.speakerIn': '{who} · {language}',
  'extension.overlay.mismatch': 'Hình như người kia đang nói {language}.',
  'extension.overlay.mismatchDetect':
    'Hình như người kia cũng đang nói {language}. Chuyển họ sang Tự nhận diện?',
  'extension.overlay.mismatchSwitch': 'Đổi',
  'extension.overlay.mismatchDismiss': 'Bỏ qua',
  'extension.overlay.pillOpen': 'Mở',
  'extension.overlay.move': 'Di chuyển khung Chatofy. Dùng các phím mũi tên.',
  'extension.overlay.resize': 'Đổi kích thước khung Chatofy. Dùng các phím mũi tên.',
  'extension.settings.interfaceLanguage': 'Ngôn ngữ giao diện',
  'extension.settings.interfaceLanguageAccount':
    'Dùng chung với tài khoản Chatofy, cả ở đây lẫn trên web.',
  'extension.settings.interfaceLanguageBrowser':
    'Đang theo ngôn ngữ của trình duyệt. Đăng nhập để tự chọn.',
  'extension.settings.interfaceLanguageFailed': 'Chưa đổi được ngôn ngữ. Bạn thử lại nhé.',
  'extension.languagePair.autoDetect': 'Tự nhận diện',
  'extension.settings.voiceFor': 'Giọng đọc {language}',
  'extension.settings.voiceForNote': 'Giọng bạn nghe trong cuộc gọi.',
  'extension.settings.speak': 'Đọc bản dịch',
  'extension.settings.voiceDefault': 'Mặc định',
  'extension.settings.voiceDefaultGender': 'Mặc định · {gender}',
  'extension.settings.voiceListFailed': 'Chưa tải được danh sách giọng đọc. Bạn thử lại nhé.',
  'extension.settings.speed': 'Tốc độ',
  'extension.settings.speedValue': '{speed}×',
  'extension.settings.volume': 'Âm lượng',
  'extension.settings.voiceSynced': 'Lưu theo tài khoản, trên web cũng dùng chung.',
  'extension.settings.voiceSignIn': 'Đăng nhập để chọn giọng đọc.',
  'extension.settings.voicePreview': 'Nghe thử',
  'extension.settings.voicePreviewLabel': 'Nghe thử {voice}',
  'extension.settings.voicePreviewStop': 'Dừng nghe thử',
  'extension.settings.voicePreviewPlaying': 'Đang phát…',
  'extension.settings.voicePreviewFailed': 'Chưa phát được đoạn nghe thử. Bạn thử lại nhé.',
  'extension.settings.voicePreviewWait': 'Bạn nghe thử nhiều quá. Đợi một phút rồi thử lại nhé.',
  'extension.settings.outboundVoice': 'Giọng đọc người khác nghe',
  'extension.settings.outboundVoiceOff':
    'Bật “Dịch lời bạn vào cuộc gọi” ở mục Dịch để chọn giọng này.',
  'extension.settings.outboundVoiceNote':
    'Người khác nghe lời bạn bằng {language} qua giọng đọc này. Chatofy luôn đọc bản dịch này, không tắt được.',
  'extension.options.display': 'Hiển thị',
  'extension.display.textSize': 'Cỡ chữ',
  'extension.display.textSize.sm': 'S',
  'extension.display.textSize.md': 'M',
  'extension.display.textSize.lg': 'L',
  'extension.display.textSize.xl': 'XL',
  'extension.display.textSize.smName': 'Nhỏ',
  'extension.display.textSize.mdName': 'Vừa',
  'extension.display.textSize.lgName': 'Lớn',
  'extension.display.textSize.xlName': 'Rất lớn',
  'extension.display.translationOnly': 'Chỉ hiện bản dịch',
  'extension.display.speakerLabels': 'Hiện người nói',
  'extension.display.timestamps': 'Hiện thời gian',
  'extension.display.order': 'Dòng mới nhất',
  'extension.display.orderBottom': 'Ở dưới cùng',
  'extension.display.orderTop': 'Ở trên cùng',
  'extension.display.backgroundOpacity': 'Độ đậm nền',
  'extension.display.backgroundOpacityNote': 'Không thấp hơn {floor} để chữ vẫn dễ đọc trên video.',
  'extension.display.localNote': 'Chỉ lưu trên trình duyệt này.',
  'extension.options.web': 'Trên web',
  'extension.web.aiContext': 'Ngữ cảnh AI',
  'extension.web.aiContextDetail': 'Tạo và sửa ngữ cảnh của bạn.',
  'extension.web.glossary': 'Bảng thuật ngữ',
  'extension.web.glossaryDetail': 'Dịch thuật ngữ theo đúng ý bạn.',
  'extension.web.history': 'Lịch sử',
  'extension.web.historyDetail': 'Những cuộc trò chuyện bạn đã dịch trên web.',
  'extension.web.team': 'Nhóm và thư viện chung',
  'extension.web.teamDetail': 'Mời thành viên và dùng chung ngữ cảnh.',
  'extension.web.billing': 'Điểm và gói',
  'extension.web.billingDetail': 'Nạp thêm điểm hoặc đổi gói.',
  'extension.web.profile': 'Hồ sơ và mật khẩu',
  'extension.web.profileDetail': 'Tên, ảnh đại diện và mật khẩu của bạn.',
  'extension.web.open': 'Mở',
  'extension.web.opensInNewTab': '{label}, mở trong thẻ mới',
  'extension.web.editContexts': 'Tạo hoặc sửa trên web',
  'extension.web.topUp': 'Nạp thêm',
  'extension.popup.openWeb': 'Trang web',
  'extension.overlay.quickSettings': 'Cài đặt nhanh',
  'extension.overlay.speak': 'Đọc bản dịch',
  'extension.overlay.speed': 'Tốc độ',
  'extension.overlay.volume': 'Âm lượng',
  'extension.overlay.textSize': 'Cỡ chữ',
  'extension.overlay.textSmaller': 'Chữ nhỏ hơn',
  'extension.overlay.textLarger': 'Chữ lớn hơn',
  'extension.overlay.allSettings': 'Tất cả cài đặt',
};
