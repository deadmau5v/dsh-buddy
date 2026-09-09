/**
 * dsh-buddy (Browser half)
 *
 * All-in-one assistant plugin for DeepSeek Harness:
 * 1. Enhanced slash command & skill search:
 *    - Search subsequent words in hyphenated/multi-word names (e.g. /poster, /generator, /best, /topic)
 *    - Fuzzy subsequence, substring, and acronym matching (e.g. /tcsp, /abpg)
 *    - Chinese & English description keyword matching (e.g. /海报, /选题)
 * 2. Universal file drag-and-drop reference support:
 *    - Not limited to images — drag any file or directory into DSH
 *    - Automatically customizes the drop overlay title to "拖放文件或图片至此处即可添加"
 *    - Resolves real OS disk path via Electron's __DSH_DESKTOP_FILE_PATH__ bridge
 *    - Renders its name accompanied by its directory (e.g. "录屏2026-08-04 14.32.51.mov (Desktop)")
 *    - Emits full relative/absolute path mention (@"Desktop/filename" or @"dir/filename")
 *    - Automatically creates workspace @reference chips in the composer
 *    - Preserves native image attachment for image files
 */
window.__ModuleLoader__.load({
	id: "dsh-buddy",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		//#region Search Enhancement Logic
		/**
		 * Calculate a relevance score for a single search token against a candidate.
		 * Higher scores indicate better matches; null means no match.
		 */
		function scoreToken(candidate, token) {
			const t = token.toLowerCase();
			const name = (candidate.name || "").toLowerCase();
			const desc = (candidate.description || "").toLowerCase();

			// 1. Exact name match
			if (name === t) return 100000;

			// 2. Name prefix match
			if (name.startsWith(t)) return 50000 - (name.length - t.length);

			// 3. Word-level matching (split on hyphens, underscores, dots, slashes)
			const words = name.split(/[-_./\s]+/);
			for (let i = 0; i < words.length; i++) {
				const w = words[i];
				if (w === t) {
					return 40000 - i * 10;
				}
			}
			for (let i = 0; i < words.length; i++) {
				const w = words[i];
				if (w.startsWith(t)) {
					return 30000 - i * 10 - (w.length - t.length);
				}
			}

			// 4. Initials / Acronym match (e.g. "tcsp" -> tencent-cloud-style-poster)
			const initials = words.map((w) => w[0] || "").join("");
			if (initials === t) return 25000;
			if (initials.startsWith(t) && t.length >= 2) return 20000;

			// 5. Name substring match
			const subIdx = name.indexOf(t);
			if (subIdx !== -1) {
				return 15000 - subIdx * 5 - (name.length - t.length);
			}

			// 6. Strict fuzzy subsequence match in name
			if (t.length >= 3) {
				let qi = 0;
				let boundaryMatches = 0;
				let consecutiveMatches = 0;
				let prevIdx = -2;
				for (let i = 0; i < name.length && qi < t.length; i++) {
					if (name[i] === t[qi]) {
						const isBoundary = i === 0 || name[i - 1] === "-" || name[i - 1] === "_";
						const isConsecutive = i === prevIdx + 1;
						if (isBoundary) boundaryMatches++;
						if (isConsecutive) consecutiveMatches++;
						prevIdx = i;
						qi++;
					}
				}
				if (qi === t.length && boundaryMatches + consecutiveMatches >= Math.ceil(t.length / 2)) {
					return 10000 + boundaryMatches * 20 + consecutiveMatches * 10 - name.length;
				}
			}

			// 7. Description match
			const descIdx = desc.indexOf(t);
			if (descIdx !== -1) {
				return 5000 - Math.min(descIdx, 2000);
			}

			return null;
		}

		/**
		 * Filter and rank candidates against a query string.
		 */
		function matchAndRankCandidates(allCandidates, rawQuery) {
			const query = rawQuery.trim();
			if (!query) return allCandidates;

			const tokens = query.split(/[\s+]+/).filter(Boolean);
			const ranked = [];

			for (let i = 0; i < allCandidates.length; i++) {
				const candidate = allCandidates[i];
				let totalScore = 0;
				let matchedAll = true;

				for (const token of tokens) {
					const s = scoreToken(candidate, token);
					if (s === null) {
						matchedAll = false;
						break;
					}
					totalScore += s;
				}

				if (matchedAll) {
					ranked.push({ candidate, score: totalScore, index: i });
				}
			}

			ranked.sort((a, b) => b.score - a.score || a.index - b.index);
			return ranked.map((r) => r.candidate);
		}

		/**
		 * Wrap one slash source's candidates() method with the enhanced matcher.
		 */
		function enhanceSource(source) {
			if (!source || source.trigger !== "/" || source.__slashSearchEnhanced) {
				return () => {};
			}
			source.__slashSearchEnhanced = true;
			const originalCandidates = source.candidates.bind(source);

			source.candidates = async function (session, req) {
				const rawQuery = req?.query ?? "";
				const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
				if (!query) {
					return originalCandidates(session, req);
				}

				// Fetch full candidate roster from this source using empty query
				let allCandidates;
				try {
					allCandidates = await originalCandidates(session, {
						...req,
						query: ""
					});
				} catch (err) {
					return originalCandidates(session, req);
				}

				if (!Array.isArray(allCandidates) || allCandidates.length === 0) {
					return originalCandidates(session, req);
				}

				const filtered = matchAndRankCandidates(allCandidates, query);
				return filtered.length > 0 ? filtered : originalCandidates(session, req);
			};

			return () => {
				source.candidates = originalCandidates;
				delete source.__slashSearchEnhanced;
			};
		}
		//#endregion

		//#region Universal File Drop Reference Support
		const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "ico", "avif"]);

		function isImageFile(file) {
			if (typeof file.type === "string" && file.type.startsWith("image/")) {
				return true;
			}
			const name = file.name || "";
			const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
			return IMAGE_EXTENSIONS.has(ext);
		}

		/**
		 * Resolve the real OS disk path of a dropped Web File.
		 * 1. Electron contextBridge: window.__DSH_DESKTOP_FILE_PATH__.getPathForFile(file)
		 * 2. File.prototype.path (legacy/direct Electron node integration)
		 * 3. File.prototype.webkitRelativePath
		 * 4. Fallback to file.name
		 */
		function getDiskPath(file) {
			try {
				if (typeof window !== "undefined" && window.__DSH_DESKTOP_FILE_PATH__ && typeof window.__DSH_DESKTOP_FILE_PATH__.getPathForFile === "function") {
					const p = window.__DSH_DESKTOP_FILE_PATH__.getPathForFile(file);
					if (p) return p;
				}
			} catch {}
			return file.path || file.webkitRelativePath || file.name || "";
		}

		/**
		 * Format dropped file into display label and prompt mention with full path.
		 */
		async function formatDroppedFile(file, cwd, remote, sessionId) {
			let rawPath = getDiskPath(file);

			// If rawPath has no directory separator, try resolving workspace path via remote index
			if (rawPath === file.name && remote?.fileReferences?.list && sessionId) {
				try {
					const listResult = await remote.fileReferences.list(sessionId, file.name);
					if (listResult?.ok && Array.isArray(listResult.value) && listResult.value.length > 0) {
						const match = listResult.value.find((c) => c.path.endsWith("/" + file.name) || c.path === file.name);
						if (match) {
							rawPath = cwd ? `${cwd}/${match.path}` : match.path;
						}
					}
				} catch {}
			}

			const normPath = rawPath.replace(/\\/g, "/");
			const normCwd = cwd ? cwd.replace(/\\/g, "/").replace(/\/+$/, "") : "";

			let relPath;
			let isInsideWorkspace = false;

			if (normCwd && (normPath === normCwd || normPath.startsWith(normCwd + "/"))) {
				relPath = normPath === normCwd ? "." : normPath.slice(normCwd.length + 1);
				isInsideWorkspace = true;
			} else {
				relPath = normPath;
			}

			const slashIdx = relPath.lastIndexOf("/");
			const fileName = slashIdx === -1 ? relPath : relPath.slice(slashIdx + 1);
			const dirName = slashIdx === -1 ? "" : relPath.slice(0, slashIdx);

			// Render name accompanied by directory: e.g. "录屏2026-08-04 14.32.51.mov (Desktop)"
			const label = dirName ? `${fileName} (${dirName})` : fileName;

			// Full path target for the prompt mention (@"Desktop/file" or @"/abs/path/file")
			const targetPath = isInsideWorkspace ? relPath : normPath;
			const mention = /\s/u.test(targetPath) ? `@"${targetPath}"` : `@${targetPath}`;

			return {
				name: fileName,
				dir: dirName,
				label,
				mention,
				path: normPath,
				targetPath,
				isInsideWorkspace
			};
		}

		/**
		 * Live-update the text in the drop overlay if present.
		 */
		function updateDropOverlayText() {
			try {
				const titleEl = document.querySelector(".YT86xG_title");
				if (titleEl && !titleEl.__dshBuddyUpdated) {
					titleEl.textContent = "拖放文件或图片至此处即可添加";
					titleEl.__dshBuddyUpdated = true;
				}
			} catch {}
		}

		function installUniversalDropHandler(ctx) {
			const onDragOver = (event) => {
				if (event.dataTransfer && event.dataTransfer.types && event.dataTransfer.types.includes("Files")) {
					event.dataTransfer.dropEffect = "copy";
					updateDropOverlayText();
				}
			};

			const onDrop = async (event) => {
				const dataTransfer = event.dataTransfer;
				if (!dataTransfer || !dataTransfer.files || dataTransfer.files.length === 0) {
					return;
				}

				const files = Array.from(dataTransfer.files);
				const docFiles = files.filter((f) => !isImageFile(f));

				// If all dropped items are images, let native DSH image attachment pipeline handle it
				if (docFiles.length === 0) {
					return;
				}

				// Intercept non-image drops
				event.preventDefault();
				event.stopPropagation();
				event.stopImmediatePropagation();

				const sessions = ctx.get("sessions");
				if (!sessions) return;

				const currentSessionId = sessions.list?.getSnapshot?.()?.current;
				if (!currentSessionId) return;

				const sessionSummary = sessions.list.getSnapshot().byId[currentSessionId];
				const cwd = sessionSummary?.cwd;

				const actx = sessions.scope(currentSessionId);
				const conversation = ctx.get("conversation");

				if (actx && conversation) {
					try {
						const input = conversation.input.for(actx);
						for (const file of docFiles) {
							const info = await formatDroppedFile(file, cwd, ctx.remote, currentSessionId);
							const snapshot = input?.state?.getSnapshot?.();

							if (snapshot && typeof snapshot.draftRev === "number") {
								const inserted = actx.emit("slash/input-insert-reference", {
									reference: {
										source: "reference",
										ref: info.mention,
										label: info.label,
										appearance: "file",
										clipboardText: info.mention
									},
									span: {
										draftRev: snapshot.draftRev,
										start: snapshot.draft.length,
										end: snapshot.draft.length
									}
								});

								if (!inserted && typeof input.setDraft === "function") {
									const cur = snapshot.draft || "";
									input.setDraft((cur ? cur + " " : "") + info.mention + " ");
								}
							} else if (input && typeof input.setDraft === "function") {
								const cur = input.state.getSnapshot()?.draft || "";
								input.setDraft((cur ? cur + " " : "") + info.mention + " ");
							}
						}
					} catch (err) {
						console.warn("[dsh-buddy] Failed to insert file reference:", err);
					}
				}
			};

			window.addEventListener("dragover", onDragOver, { capture: true });
			window.addEventListener("drop", onDrop, { capture: true });

			return () => {
				window.removeEventListener("dragover", onDragOver, { capture: true });
				window.removeEventListener("drop", onDrop, { capture: true });
			};
		}
		//#endregion

		function apply(ctx) {
			const disposers = [];

			// 1. Setup Slash Search Enhancer
			function setupSlashSearch(inputTriggers) {
				if (!inputTriggers) return;

				if (Array.isArray(inputTriggers.live?.sources)) {
					for (const src of inputTriggers.live.sources) {
						if (src && src.trigger === "/") {
							disposers.push(enhanceSource(src));
						}
					}
				}

				const origRegisterSource = inputTriggers.registerSource.bind(inputTriggers);
				inputTriggers.registerSource = function (src) {
					if (src && src.trigger === "/") {
						disposers.push(enhanceSource(src));
					}
					return origRegisterSource(src);
				};
				disposers.push(() => {
					inputTriggers.registerSource = origRegisterSource;
				});
			}

			const inputTriggers = ctx.get("inputTriggers");
			if (inputTriggers) {
				setupSlashSearch(inputTriggers);
			} else {
				ctx.inject(["inputTriggers"], (subCtx) => {
					setupSlashSearch(subCtx.get("inputTriggers"));
				});
			}

			// 2. Setup Universal File Drop Reference Handler
			disposers.push(installUniversalDropHandler(ctx));

			// 3. Update dictionary for conversation namespace if available without throwing
			try {
				const locale = ctx.get("locale");
				if (locale && typeof locale.register === "function") {
					const existingDict = locale.dicts?.get("conversation");
					if (existingDict) {
						const zhDict = existingDict.get("zh");
						if (zhDict) zhDict["image.dropTitle"] = "拖放文件或图片至此处即可添加";
						const enDict = existingDict.get("en");
						if (enDict) enDict["image.dropTitle"] = "Drag files or images here to add them";
					}
				}
			} catch {}

			console.log("[dsh-buddy] DSH Buddy loaded: slash search & universal file drop active");

			return () => {
				for (const dispose of disposers) {
					try {
						dispose();
					} catch {}
				}
			};
		}

		exports.scoreToken = scoreToken;
		exports.matchAndRankCandidates = matchAndRankCandidates;
		exports.enhanceSource = enhanceSource;
		exports.isImageFile = isImageFile;
		exports.getDiskPath = getDiskPath;
		exports.formatDroppedFile = formatDroppedFile;
		exports.apply = apply;
		return module.exports;
	}
});
