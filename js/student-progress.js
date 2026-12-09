/* Same-origin bridge for standalone A1 worksheets and tests.
   Scores are stored locally first, then reported to the authenticated parent app. */
(function () {
  "use strict";
  const RESULTS_KEY = "deutsch_a1_results_v1";
  const OFFLINE_CACHE_KEY = "deutsch_a1_offline_student_cache_v1";

  function currentStudentId() {
    try {
      const cached = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || "null");
      if (cached && cached.user && cached.user.role === "student" && cached.user.id) return String(cached.user.id);
    } catch (_) {}
    try {
      const session = JSON.parse(localStorage.getItem("deutsch_a1_session_v1") || "null");
      if (session && session.role === "student" && session.id) return String(session.id);
    } catch (_) {}
    return "local";
  }

  function storageKey(key) {
    return `deutsch_a1_embedded:${currentStudentId()}:${String(key || "progress")}`;
  }

  function numeric(value) {
    if (value && typeof value === "object") return Number(value.correct ?? value.score ?? 0) || 0;
    return Number(value) || 0;
  }

  function report(lessonId, title, completed, scoreMap, totalExercises, scoreTotals) {
    const id = String(lessonId || "embedded-exercise");
    const doneMap = completed && typeof completed === "object" ? completed : {};
    const scores = scoreMap && typeof scoreMap === "object" ? scoreMap : {};
    const totals = scoreTotals && typeof scoreTotals === "object" ? scoreTotals : {};
    const completedExercises = Object.values(doneMap).filter(Boolean).length;
    const total = Math.max(0, Number(totalExercises) || Object.keys(doneMap).length || Object.keys(scores).length);
    const points = Object.values(scores).reduce((sum, value) => sum + numeric(value), 0);
    let maxPoints = Object.values(totals).reduce((sum, value) => sum + numeric(value), 0);
    if (!maxPoints) {
      maxPoints = Object.values(scores).reduce((sum, value) => {
        if (value && typeof value === "object" && Number.isFinite(Number(value.total))) return sum + (Number(value.total) || 0);
        return sum + 1;
      }, 0);
    }
    const lessonMatch = id.match(/lektion[-_ ]?(\d+)/i);
    const updatedAt = new Date().toISOString();
    const attemptKey = storageKey(`${id}:attempt`);
    let attemptId = "";
    try {
      attemptId = sessionStorage.getItem(attemptKey) || "";
      if (!attemptId) {
        attemptId = `embedded-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        sessionStorage.setItem(attemptKey, attemptId);
      }
    } catch (_) {
      attemptId = `embedded-${Date.now()}`;
    }

    const payload = {
      type: "deutsch-a1-progress-report",
      moduleId: id,
      title: String(title || id),
      points,
      maxPoints,
      percent: maxPoints ? Math.round(points / maxPoints * 100) : 0,
      completedExercises,
      totalExercises: total,
      completed: doneMap,
      scores,
      scoreTotals: totals,
      visited: doneMap,
      lessonNumber: lessonMatch ? Number(lessonMatch[1]) : 0,
      contentType: "test",
      activityType: "test",
      source: "embedded-exercise",
      attemptId,
      updatedAt
    };

    try {
      const all = JSON.parse(localStorage.getItem(RESULTS_KEY) || "{}");
      const uid = currentStudentId();
      if (uid !== "local") {
        if (!all[uid] || typeof all[uid] !== "object") all[uid] = {};
        all[uid][id] = payload;
        localStorage.setItem(RESULTS_KEY, JSON.stringify(all));
      }
      localStorage.setItem(storageKey(id), JSON.stringify(payload));
    } catch (_) {}

    if (window.parent && window.parent !== window) {
      try { window.parent.postMessage(payload, window.location.origin); }
      catch (_) { try { window.parent.postMessage(payload, "*"); } catch (_) {} }
    }
    return payload;
  }

  window.DeutschA1Progress = window.DeutschA1Progress || { storageKey, report };
})();
