import assert from "node:assert/strict";
import test from "node:test";

let exported = {};
globalThis.window = {
	__ModuleLoader__: {
		load: ({ factory }) => {
			exported = factory(() => ({}));
		}
	},
	__DSH_DESKTOP_FILE_PATH__: {
		getPathForFile: (file) => file.__realDiskPath || file.path || ""
	}
};

await import("../lib/client.js");
const {
	scoreToken,
	matchAndRankCandidates,
	enhanceSource,
	isImageFile,
	getDiskPath,
	formatDroppedFile
} = exported;

const mockSkills = [
	{
		name: "adp-best-practice-generator",
		description: "写、改、润腾讯云 ADP（智能体开发平台）中文运营/社区稿。覆盖最佳实践、产品能力、技术接入、案例复盘。"
	},
	{
		name: "adp-release-notes-generator",
		description: "用于撰写、润色腾讯云 ADP（智能体开发平台）版本更新文档、产品动态（Release Notes）与新特性发布文案。"
	},
	{
		name: "adp-topic-generator",
		description: "生成腾讯云 ADP（智能体开发平台）高质量最佳实践选题思路和文章大纲"
	},
	{
		name: "docx",
		description: "Comprehensive document creation, editing, and analysis"
	},
	{
		name: "tencent-cloud-style-poster-generator",
		description: "生成腾讯云官方品牌视觉风格的图像提示词。适用于公众号封面、活动海报、视频封面、产品图、信息图和品牌物料设计。"
	}
];

test("1. Searching subsequent word 'poster' finds tencent-cloud-style-poster-generator", () => {
	const results = matchAndRankCandidates(mockSkills, "poster");
	assert.ok(results.length > 0);
	assert.equal(results[0].name, "tencent-cloud-style-poster-generator");
});

test("2. Searching Chinese description '海报' finds poster generator", () => {
	const results = matchAndRankCandidates(mockSkills, "海报");
	assert.ok(results.length > 0);
	assert.equal(results[0].name, "tencent-cloud-style-poster-generator");
});

test("3. Acronym search 'tcsp' finds tencent-cloud-style-poster-generator", () => {
	const results = matchAndRankCandidates(mockSkills, "tcsp");
	assert.ok(results.length > 0);
	assert.equal(results[0].name, "tencent-cloud-style-poster-generator");
});

test("4. Multimodal detection splits native-upload types from path-reference types", () => {
	// Images upload through the native attachment pipeline.
	assert.equal(isImageFile({ name: "photo.png", type: "image/png" }), true);
	assert.equal(isImageFile({ name: "banner.jpg", type: "image/jpeg" }), true);
	assert.equal(isImageFile({ name: "icon.svg", type: "image/svg+xml" }), true);

	// PDF, audio and video are also handled natively, so they must NOT be
	// intercepted as path references.
	assert.equal(isImageFile({ name: "doc.pdf", type: "application/pdf" }), true);
	assert.equal(isImageFile({ name: "audio.mp3", type: "audio/mpeg" }), true);
	assert.equal(isImageFile({ name: "video.mov", type: "video/quicktime" }), true);

	// Detected by extension when the browser reports an empty or generic type.
	assert.equal(isImageFile({ name: "clip.mkv", type: "" }), true);
	assert.equal(isImageFile({ name: "sound.flac", type: "application/octet-stream" }), true);

	// Everything else becomes an @path reference instead of an upload.
	assert.equal(isImageFile({ name: "main.ts", type: "" }), false);
	assert.equal(isImageFile({ name: "data.json", type: "application/json" }), false);
	assert.equal(isImageFile({ name: "README.md", type: "text/markdown" }), false);
	assert.equal(isImageFile({ name: "archive.zip", type: "application/zip" }), false);
});

test("5. Real desktop file path via __DSH_DESKTOP_FILE_PATH__ resolves full relative path and directory", async () => {
	// Simulating Electron drag where Web File object only has name in JS,
	// but __DSH_DESKTOP_FILE_PATH__.getPathForFile(file) returns the real disk path:
	const mockFile = {
		name: "录屏2026-08-04 14.32.51.mov",
		__realDiskPath: "/Users/d5v/Desktop/录屏2026-08-04 14.32.51.mov"
	};
	const cwd = "/Users/d5v";

	const result = await formatDroppedFile(mockFile, cwd);
	assert.equal(result.name, "录屏2026-08-04 14.32.51.mov");
	assert.equal(result.dir, "Desktop");
	assert.equal(result.label, "录屏2026-08-04 14.32.51.mov (Desktop)");
	assert.equal(result.mention, '@"Desktop/录屏2026-08-04 14.32.51.mov"');
	assert.equal(result.targetPath, "Desktop/录屏2026-08-04 14.32.51.mov");
	assert.equal(result.isInsideWorkspace, true);
});

test("6. Dropped file in workspace subfolder formats name with directory", async () => {
	const mockFile = {
		name: "Button.tsx",
		path: "/Users/d5v/codes/my-app/src/components/Button.tsx"
	};
	const cwd = "/Users/d5v/codes/my-app";

	const result = await formatDroppedFile(mockFile, cwd);
	assert.equal(result.name, "Button.tsx");
	assert.equal(result.dir, "src/components");
	assert.equal(result.label, "Button.tsx (src/components)");
	assert.equal(result.mention, "@src/components/Button.tsx");
	assert.equal(result.isInsideWorkspace, true);
});

test("7. Dropped file in workspace root formats name without redundant directory", async () => {
	const mockFile = {
		name: "package.json",
		path: "/Users/d5v/codes/my-app/package.json"
	};
	const cwd = "/Users/d5v/codes/my-app";

	const result = await formatDroppedFile(mockFile, cwd);
	assert.equal(result.name, "package.json");
	assert.equal(result.dir, "");
	assert.equal(result.label, "package.json");
	assert.equal(result.mention, "@package.json");
	assert.equal(result.isInsideWorkspace, true);
});

test("8. Dropped file with spaces formats quoted mention", async () => {
	const mockFile = {
		name: "my report.pdf",
		path: "/Users/d5v/codes/my-app/docs/annual reports/my report.pdf"
	};
	const cwd = "/Users/d5v/codes/my-app";

	const result = await formatDroppedFile(mockFile, cwd);
	assert.equal(result.name, "my report.pdf");
	assert.equal(result.dir, "docs/annual reports");
	assert.equal(result.label, "my report.pdf (docs/annual reports)");
	assert.equal(result.mention, '@"docs/annual reports/my report.pdf"');
});

test("9. Fallback via remote.fileReferences.list when web browser lacks disk path bridge", async () => {
	const mockFile = {
		name: "my-script.py"
		// no path, no bridge result
	};
	const cwd = "/Users/d5v/my-project";
	const mockRemote = {
		fileReferences: {
			list: async (sessionId, query) => ({
				ok: true,
				value: [{ path: "scripts/python/my-script.py" }]
			})
		}
	};

	const result = await formatDroppedFile(mockFile, cwd, mockRemote, "session-1");
	assert.equal(result.name, "my-script.py");
	assert.equal(result.dir, "scripts/python");
	assert.equal(result.label, "my-script.py (scripts/python)");
	assert.equal(result.mention, "@scripts/python/my-script.py");
});
