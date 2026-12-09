/* Self-contained multiple-choice runner for the supplied A2 lesson tests. */
(function () {
  "use strict";
  const data = window.A2_TEST_DATA;
  const root = document.getElementById("testRoot");
  if (!root || !data || !Array.isArray(data.questions) || !data.questions.length) {
    if (root) root.innerHTML = '<p dir="rtl">تعذر تحميل أسئلة هذا الاختبار.</p>';
    return;
  }

  const questions = data.questions;
  const lesson = Number(data.lesson) || 0;
  const offlineCacheKey = "deutsch_a1_offline_student_cache_v1";
  let studentId = "local";
  try {
    const cache = JSON.parse(localStorage.getItem(offlineCacheKey) || "null");
    if (cache?.user?.id) studentId = String(cache.user.id);
  } catch (_) {}
  const storageKey = `deutsch_a1_a2_test:${studentId}:lesson-${lesson}`;
  const makeAttemptId = () => `a2-${lesson}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch (_) {}
  let index = Math.max(0, Math.min(questions.length - 1, Number(saved.index) || 0));
  let answers = saved.answers && typeof saved.answers === "object" ? saved.answers : {};
  let checked = saved.checked && typeof saved.checked === "object" ? saved.checked : {};
  let optionOrders = saved.optionOrders && typeof saved.optionOrders === "object" ? saved.optionOrders : {};
  let finished = saved.finished === true;
  let attemptId = String(saved.attemptId || makeAttemptId());

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  }
  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify({ index, answers, checked, optionOrders, finished, attemptId })); } catch (_) {}
  }
  function optionsFor(questionIndex) {
    const question=questions[questionIndex];
    if(!Array.isArray(optionOrders[questionIndex])){
      const order=(question.options||[]).map((_,i)=>i);
      for(let i=order.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
      optionOrders[questionIndex]=order;
    }
    return optionOrders[questionIndex];
  }
  function sendReport() {
    const completed = {};
    const scores = {};
    const labels = {};
    let points = 0;
    questions.forEach((question, i) => {
      const key = `q${i + 1}`;
      const correct = Number(answers[i]) === Number(question.a);
      completed[key] = true;
      scores[key] = { correct: correct ? 1 : 0, total: 1 };
      labels[key] = String(question.q || `Frage ${i + 1}`);
      if (correct) points++;
    });
    const payload = {
      type: "deutsch-a1-progress-report",
      moduleId: `a2-lesson-${lesson}-test`,
      title: `A2 · Lektion ${lesson} · ${data.title || "Test"}`,
      points,
      maxPoints: questions.length,
      percent: Math.round(points / questions.length * 100),
      completedExercises: questions.length,
      totalExercises: questions.length,
      completed,
      scores,
      exerciseLabels: labels,
      lessonNumber: lesson,
      contentType: "test",
      activityType: "test",
      source: "a2-embedded-test",
      level: "A2",
      attemptId,
      updatedAt: new Date().toISOString()
    };
    try {
      const all = JSON.parse(localStorage.getItem("deutsch_a1_results_v1") || "{}");
      if (studentId !== "local") {
        all[studentId] = all[studentId] && typeof all[studentId] === "object" ? all[studentId] : {};
        all[studentId][payload.moduleId] = payload;
        localStorage.setItem("deutsch_a1_results_v1", JSON.stringify(all));
      }
    } catch (_) {}
    if (window.parent && window.parent !== window) {
      try { window.parent.postMessage(payload, window.location.origin); }
      catch (_) { try { window.parent.postMessage(payload, "*"); } catch (_) {} }
    }
  }
  function scoreNow() {
    return questions.reduce((score, question, i) => score + (Number(answers[i]) === Number(question.a) ? 1 : 0), 0);
  }
  function finish() {
    finished = true;
    save();
    sendReport();
    renderResult();
  }
  function renderQuestion() {
    const question = questions[index];
    const selected = Object.prototype.hasOwnProperty.call(answers, index) ? Number(answers[index]) : -1;
    const isChecked = checked[index] === true;
    const percent = Math.round((index / questions.length) * 100);
    const options = optionsFor(index).map((originalIndex, displayIndex) => {
      const option=(question.options||[])[originalIndex];
      const isCorrect = originalIndex === Number(question.a);
      const className = isChecked && isCorrect ? "option correct" : isChecked && originalIndex === selected ? "option wrong" : selected === originalIndex ? "option selected" : "option";
      return `<button type="button" class="${className}" data-option="${originalIndex}" ${isChecked ? "disabled" : ""}><span class="option-letter">${String.fromCharCode(65 + displayIndex)}</span><span>${escapeHtml(option)}</span></button>`;
    }).join("");
    const feedback = isChecked
      ? `<div class="feedback ${selected === Number(question.a) ? "good" : "bad"}">${selected === Number(question.a) ? "✓ إجابة صحيحة" : `الإجابة الصحيحة: ${escapeHtml(question.options?.[question.a] || "")}`}<p>${escapeHtml(question.why || "")}</p></div>`
      : "";
    root.innerHTML = `<div class="stats"><span>السؤال ${index + 1} من ${questions.length}</span><strong>${scoreNow()} نقطة</strong></div>
      <div class="progress"><span style="width:${percent}%"></span></div>
      <div class="q-number">FRAGE ${index + 1}</div>
      <h2 class="question" dir="auto">${escapeHtml(question.q)}</h2>
      <p class="hint">اختار جواباً واحداً فقط.</p>
      <div class="options">${options}</div>${feedback}
      <div class="controls"><button type="button" class="control secondary" data-back ${index === 0 ? "disabled" : ""}>السابق</button>
      ${isChecked ? `<button type="button" class="control" data-next>${index === questions.length - 1 ? "عرض النتيجة" : "السؤال التالي"}</button>` : `<button type="button" class="control" data-check ${selected < 0 ? "disabled" : ""}>تحقق من الجواب</button>`}</div>`;
  }
  function renderResult() {
    const score = scoreNow();
    const percent = Math.round(score / questions.length * 100);
    const rows = questions.map((question, i) => {
      const ok = Number(answers[i]) === Number(question.a);
      return `<article class="review-item"><strong>${i + 1}. ${escapeHtml(question.q)}</strong>
        <small class="${ok ? "ok" : "no"}">${ok ? "✓ جواب صحيح" : "✕ جواب غير صحيح"}</small>
        <small>الجواب: ${escapeHtml(question.options?.[question.a] || "")}</small>
        <small>${escapeHtml(question.why || "")}</small></article>`;
    }).join("");
    root.innerHTML = `<div class="result"><div class="score-circle">${percent}%</div><h2>انتهى الاختبار!</h2>
      <p>نتيجتك: <strong>${score} / ${questions.length}</strong></p>
      <div class="controls"><button type="button" class="control secondary" data-retry>إعادة الاختبار</button><button type="button" class="control" data-back-home>رجوع إلى دروس A2</button></div>
      <div class="review">${rows}</div></div>`;
  }
  function render() { save(); if (finished) renderResult(); else renderQuestion(); }

  root.addEventListener("click", event => {
    const option = event.target.closest("[data-option]");
    if (option && !finished && checked[index] !== true) {
      answers[index] = Number(option.dataset.option);
      renderQuestion();
      return;
    }
    if (event.target.closest("[data-check]")) {
      if (answers[index] === undefined) return;
      checked[index] = true;
      renderQuestion();
      return;
    }
    if (event.target.closest("[data-next]")) {
      if (index === questions.length - 1) finish();
      else { index++; render(); }
      return;
    }
    if (event.target.closest("[data-back]")) {
      index = Math.max(0, index - 1);
      render();
      return;
    }
    if (event.target.closest("[data-retry]")) {
      index = 0; answers = {}; checked = {}; optionOrders = {}; finished = false; attemptId = makeAttemptId();
      render();
      return;
    }
    if (event.target.closest("[data-back-home]")) {
      if (window.parent && window.parent !== window) window.parent.postMessage({ type: "deutsch-a2-close-test" }, window.location.origin);
    }
  });
  document.querySelector(".back")?.addEventListener("click", () => {
    if (window.parent && window.parent !== window) window.parent.postMessage({ type: "deutsch-a2-close-test" }, window.location.origin);
  });
  if (finished) renderResult(); else renderQuestion();
})();
