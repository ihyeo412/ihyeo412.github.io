(() => {
  let hikeId = null;
  let unsubscribe = null;
  let replies = [];
  let loadError = false;
  const replyOpen = new Set();
  const rootReplyOpen = new Set();
  const replyDrafts = new Map();

  function commentIconButton(target, label, open, nested) {
    const id = escapeHtml(target);
    const hikeComment = nested === 'hike';
    const formId = escapeHtml((hikeComment ? 'hike-comment-form-' : nested ? 'reply-form-' : 'root-reply-form-') + target);
    return `<button type="button" class="reply-comment-toggle"
      ${hikeComment ? `data-hike-comment-toggle="${id}"` : nested ? `data-reply-compose-toggle="${id}"` : `data-root-reply-toggle="${id}"`}
      aria-label="${escapeHtml(label)}" title="${hikeComment ? '새 댓글 작성' : '댓글 달기'}" aria-expanded="${open}"
      aria-controls="${formId}">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
        stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-4.5 3v-3H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/>
      </svg>
    </button>`;
  }

  window.renderRsvpRootReplyToggle = function(rsvpId, attendeeUid = null) {
    const target = attendeeUid ? 'a:' + attendeeUid : 'l:' + rsvpId;
    return commentIconButton(target, '이 참가 댓글에 답글 달기', rootReplyOpen.has(target), false);
  };

  window.renderRsvpReplyArea = function(rsvpId, signedIn, attendeeUid = null) {
    const id = escapeHtml(String(attendeeUid || rsvpId));
    const rawTarget = attendeeUid ? 'a:' + attendeeUid : 'l:' + rsvpId;
    const target = escapeHtml(rawTarget);
    return `<div class="rsvp-replies">
      ${signedIn ? `<form class="rsvp-reply-form" id="root-reply-form-${target}" data-root-reply-target="${target}"
          data-rsvp-reply-form ${rootReplyOpen.has(rawTarget) ? '' : 'hidden'}
          ${attendeeUid ? `data-attendee-uid="${id}"` : `data-rsvp-id="${id}"`}>
          <textarea name="reply" rows="2" maxlength="1000" required
            placeholder="이 참가 신청에 대한 답글을 입력하세요"></textarea>
          <button type="submit" class="btn btn-solid btn-sm">답글 등록</button>
        </form>` : ''}
      <div class="rsvp-replies-list" data-rsvp-replies="${target}" aria-live="polite"></div>
    </div>`;
  };

  function renderReplyItem(reply, depth, parent) {
        const date = reply.createdAt && typeof reply.createdAt.toDate === 'function'
          ? reply.createdAt.toDate() : null;
        const own = !!getCurrentUid() && reply.ownerUid === getCurrentUid();
        const deleted = reply.deleted === true;
        const id = escapeHtml(reply.id);
        return `<div class="rsvp-reply-item reply-depth-${Math.min(depth, 3)}">
          ${parent ? `<div class="reply-parent-label">↳ ${escapeHtml(parent.deleted ? '삭제된 댓글' : parent.authorName)}에게 답글</div>` : ''}
          <div class="rsvp-reply-head">
            <strong>${escapeHtml(reply.authorName)}</strong>
            ${date ? `<span class="rsvp-time">${escapeHtml(formatRsvpTime(date))}</span>` : ''}
            ${reply.editedAt && !deleted ? '<span class="rsvp-edited">(수정됨)</span>' : ''}
            <span class="rsvp-reply-actions">
              ${own && !deleted ? `<button type="button" class="action-btn" data-reply-action="edit" data-reply-id="${id}">수정</button>` : ''}
              ${(own || isAdmin()) && !deleted ? `<button type="button" class="action-btn delete" data-reply-action="delete" data-reply-id="${id}">삭제</button>` : ''}
            </span>
            ${!deleted ? commentIconButton(reply.id, reply.authorName + '에게 댓글 달기', replyOpen.has(reply.id), true) : ''}
          </div>
          <div class="rsvp-reply-text">${deleted ? '<span class="rsvp-edited">삭제된 댓글입니다.</span>' : escapeHtml(reply.text)}</div>
          ${!deleted && getCurrentUid() && getCurrentUser() ? `<form class="rsvp-reply-form nested-reply-form"
              id="reply-form-${id}" data-nested-reply-form="${id}" ${replyOpen.has(reply.id) ? '' : 'hidden'}>
              <label class="reply-input-label">${escapeHtml(reply.authorName)}에게 답글
                <textarea name="reply" rows="2" maxlength="1000" required placeholder="답글을 입력하세요">${escapeHtml(replyDrafts.get(reply.id) || '')}</textarea>
              </label>
              <button type="submit" class="btn btn-solid btn-sm">답글 등록</button>
            </form>` : ''}
        </div>`;
  }

  function paintReplies() {
    document.querySelectorAll('[data-rsvp-replies]').forEach(container => {
      if (loadError) {
        container.innerHTML = '<p class="rsvp-reply-error">답글을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>';
        return;
      }
      const items = replies.filter(r => (r.rsvpIndex === -2 ? 'g:' : r.rsvpIndex === -1 ? 'a:' : 'l:') + r.rsvpId === container.dataset.rsvpReplies);
      const byId = new Map(items.map(r => [r.id, r]));
      const children = new Map();
      const roots = [];
      items.forEach(r => {
        if (r.parentReplyId && byId.has(r.parentReplyId)) {
          if (!children.has(r.parentReplyId)) children.set(r.parentReplyId, []);
          children.get(r.parentReplyId).push(r);
        } else roots.push(r);
      });
      const active = document.activeElement;
      const activeForm = active && active.closest('[data-nested-reply-form]');
      const focusId = activeForm && container.contains(active) ? activeForm.dataset.nestedReplyForm : null;
      const selection = focusId ? [active.selectionStart, active.selectionEnd] : null;
      const stack = roots.slice().reverse().map(r => [r, 0, null]);
      const seen = new Set();
      const html = [];
      while (stack.length) {
        const [reply, depth, parent] = stack.pop();
        if (seen.has(reply.id)) continue;
        seen.add(reply.id);
        html.push(renderReplyItem(reply, depth, parent));
        (children.get(reply.id) || []).slice().reverse().forEach(child => stack.push([child, depth + 1, reply]));
      }
      container.innerHTML = html.join('');
      if (focusId) {
        const form = [...container.querySelectorAll('[data-nested-reply-form]')].find(f => f.dataset.nestedReplyForm === focusId);
        const input = form && form.elements.reply;
        if (input && replyOpen.has(focusId)) {
          input.focus();
          if (selection) input.setSelectionRange(...selection);
        }
      }
    });
  }

  window.paintRsvpReplies = paintReplies;
  window.hasRsvpAttendanceReplies = uid => replies.some(r => r.rsvpIndex === -1 && r.rsvpId === uid);

  const commentOpen = new Map();
  const commentDrafts = new Map();
  window.renderHikeCommentToggle = id => commentIconButton(id, '새 댓글 작성', commentOpen.get(id) === true, 'hike');
  window.renderHikeCommentControls = function(id) {
    return `<div class="hike-comment-compose">
      ${getCurrentUid() && getCurrentUser() ? `<form class="hike-comment-form" id="hike-comment-form-${escapeHtml(id)}"
          data-hike-comment-form="${escapeHtml(id)}" ${commentOpen.get(id) ? '' : 'hidden'}>
        <label>댓글 작성<textarea name="comment" rows="3" maxlength="1000" required placeholder="댓글을 입력하세요">${escapeHtml(commentDrafts.get(id) || '')}</textarea></label>
        <button type="submit" class="btn btn-solid btn-sm">댓글 등록</button>
      </form>` : ''}
      <div class="rsvp-replies-list" data-rsvp-replies="g:${escapeHtml(id)}" aria-live="polite"></div>
    </div>`;
  };
  document.addEventListener('input', event => {
    const form = event.target.closest('[data-hike-comment-form]');
    if (form) commentDrafts.set(form.dataset.hikeCommentForm, form.elements.comment.value);
    const nested = event.target.closest('[data-nested-reply-form]');
    if (nested) replyDrafts.set(nested.dataset.nestedReplyForm, nested.elements.reply.value);
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-reply-compose-toggle], [data-root-reply-toggle], [data-hike-comment-toggle]');
    if (!button) return;
    if (!getCurrentUid() || !getCurrentUser()) { openAuthModal(false); return; }
    const form = document.getElementById(button.getAttribute('aria-controls'));
    if (!form) return;
    const open = form.hidden;
    form.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (button.dataset.hikeCommentToggle) {
      commentOpen.set(button.dataset.hikeCommentToggle, open);
    } else {
      const set = button.dataset.replyComposeToggle ? replyOpen : rootReplyOpen;
      const key = button.dataset.replyComposeToggle || button.dataset.rootReplyToggle;
      if (open) set.add(key);
      else set.delete(key);
    }
    if (open) form.querySelector('textarea')?.focus();
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.matches('[data-nested-reply-form]')) {
      event.preventDefault();
      const uid = getCurrentUid(), authorName = getCurrentUser(), id = hikeId;
      if (!uid || !authorName || !id) { openAuthModal(false); return; }
      const parent = replies.find(r => r.id === form.dataset.nestedReplyForm && r.deleted !== true);
      const text = form.elements.reply.value.trim();
      if (!parent || !text || text.length > 1000) return;
      const button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      button.disabled = true;
      try {
        await db.collection('hikes').doc(id).collection('rsvpReplies').add({
          rsvpId: parent.rsvpId, rsvpIndex: parent.rsvpIndex, parentReplyId: parent.id,
          ownerUid: uid, authorName, text, createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        replyDrafts.delete(parent.id);
        replyOpen.delete(parent.id);
        paintReplies();
      } catch (err) {
        console.error('답글 등록 실패:', err);
        alert(`답글을 등록하지 못했습니다.\n(${err.code || err.message})`);
      } finally { button.disabled = false; }
      return;
    }
    if (!form.matches('[data-hike-comment-form]')) return;
    event.preventDefault();
    const uid = getCurrentUid(), authorName = getCurrentUser(), id = form.dataset.hikeCommentForm;
    if (!uid || !authorName) { openAuthModal(false); return; }
    const text = form.elements.comment.value.trim();
    if (!text || text.length > 1000 || !hikesState.some(h => h.id === id)) return;
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await db.collection('hikes').doc(id).collection('rsvpReplies').add({
        rsvpId: id, rsvpIndex: -2, ownerUid: uid, authorName, text,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      form.elements.comment.value = '';
      commentDrafts.delete(id);
      commentOpen.set(id, false);
      const currentForm = document.getElementById(form.id) || form;
      currentForm.hidden = true;
      const toggle = [...document.querySelectorAll('[data-hike-comment-toggle]')]
        .find(b => b.dataset.hikeCommentToggle === id);
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
    } catch (err) {
      console.error('댓글 등록 실패:', err);
      alert(`댓글을 등록하지 못했습니다.\n(${err.code || err.message})`);
    } finally { button.disabled = false; }
  });

  window.stopRsvpReplies = function() {
    if (unsubscribe) unsubscribe();
    unsubscribe = null;
    hikeId = null;
    replies = [];
    loadError = false;
  };

  window.mountRsvpReplies = function(id) {
    if (hikeId === id && unsubscribe) { paintReplies(); return; }
    window.stopRsvpReplies();
    hikeId = id;
    paintReplies();
    unsubscribe = db.collection('hikes').doc(id).collection('rsvpReplies')
      .orderBy('createdAt', 'asc').onSnapshot(snapshot => {
        if (hikeId !== id) return;
        replies = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
        loadError = false;
        if (window.refreshHikeAttendanceThreads) window.refreshHikeAttendanceThreads();
        paintReplies();
      }, err => {
        if (hikeId !== id) return;
        console.error('참가 신청 답글 불러오기 실패:', err);
        loadError = true;
        paintReplies();
      });
  };

  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!form.matches('[data-rsvp-reply-form]')) return;
    event.preventDefault();
    const uid = getCurrentUid();
    const authorName = getCurrentUser();
    const id = hikeId;
    if (!uid || !authorName || !id) { openAuthModal(false); return; }
    const input = form.elements.reply;
    const text = input.value.trim();
    if (!text || text.length > 1000) return;
    const hike = hikesState.find(h => h.id === id);
    const attendeeUid = form.dataset.attendeeUid;
    const index = attendeeUid ? -1 : (hike && hike.rsvps || []).findIndex(r => String(r.id) === form.dataset.rsvpId);
    if (attendeeUid ? !getHikeAttendance(hike).some(p => p.uid === attendeeUid) : index < 0) {
      alert('참가 신청을 찾을 수 없습니다.'); return;
    }
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await db.collection('hikes').doc(id).collection('rsvpReplies').add({
        rsvpId: attendeeUid || hike.rsvps[index].id, rsvpIndex: index, ownerUid: uid, authorName, text,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      input.value = '';
      rootReplyOpen.delete(form.dataset.rootReplyTarget);
      const currentForm = document.getElementById(form.id) || form;
      currentForm.hidden = true;
      const toggle = [...document.querySelectorAll('[data-root-reply-toggle]')]
        .find(b => b.dataset.rootReplyToggle === form.dataset.rootReplyTarget);
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
    } catch (err) {
      console.error('답글 등록 실패:', err);
      alert(`답글을 등록하지 못했습니다.\n(${err.code || err.message})`);
    } finally { button.disabled = false; }
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-reply-action]');
    if (!button || !hikeId) return;
    const id = hikeId;
    const reply = replies.find(r => r.id === button.dataset.replyId);
    if (!reply) return;
    const own = !!getCurrentUid() && reply.ownerUid === getCurrentUid();
    const action = button.dataset.replyAction;
    const ref = db.collection('hikes').doc(id).collection('rsvpReplies').doc(reply.id);
    try {
      if (action === 'edit' && own) {
        const value = prompt('답글을 수정해 주세요.', reply.text);
        if (value === null) return;
        const text = value.trim();
        if (!text || text.length > 1000) { alert('답글은 1~1000자로 입력해 주세요.'); return; }
        await ref.update({ text, editedAt: firebase.firestore.FieldValue.serverTimestamp() });
      } else if (action === 'delete' && (own || isAdmin())) {
        if (!confirm('이 답글을 삭제하시겠습니까?')) return;
        await ref.update({ text: '', deleted: true, editedAt: firebase.firestore.FieldValue.serverTimestamp() });
      }
    } catch (err) {
      console.error('답글 변경 실패:', err);
      alert(`답글을 변경하지 못했습니다.\n(${err.code || err.message})`);
    }
  });
})();

(() => {
  let records = new Map();
  let unsubscribe = null;
  let ready = false;
  let loadError = false;
  const pending = new Set();
  const notices = new Map();
  const nameKey = name => String(name || '').normalize('NFKC').trim().toLowerCase();

  function hikeRecords(id) {
    return records.get(id) || [];
  }

  // 기존 참가 댓글도 유지합니다. 버튼으로 취소한 회원은 기존 집계에서 제외합니다.
  window.getHikeAttendance = function(hike) {
    if (!hike) return [];
    const people = new Map();
    (hike.rsvps || []).forEach(r => {
      const key = nameKey(r.username);
      if (key) people.set(key, { nickname: String(r.username).trim(), uid: null, guest: false });
    });
    hikeRecords(hike.id).forEach(r => {
      const key = nameKey(r.nickname);
      if (!key) return;
      if (r.attending === true) people.set(key, { nickname: r.nickname, uid: r.ownerUid, guest: r.guest === true });
      else people.delete(key);
    });
    return [...people.values()];
  };

  window.getHikeAttendanceCount = hike => getHikeAttendance(hike).reduce((count, person) => count + 1 + (person.guest ? 1 : 0), 0);

  function isMyPerson(person, user, uid) {
    return !!uid && (person.uid ? person.uid === uid : nameKey(person.nickname) === nameKey(user));
  }

  window.renderHikeAttendance = function(hike) {
    const people = getHikeAttendance(hike);
    const user = getCurrentUser();
    const uid = getCurrentUid();
    const joined = people.some(p => isMyPerson(p, user, uid));
    const busy = pending.has(hike.id);
    return `<section class="rsvp-section attendance-panel" data-hike-attendance="${escapeHtml(hike.id)}">
      <div class="attendance-top">
        <div><h3>참가 신청</h3>
          <div class="attendance-count" aria-live="polite"><strong>${ready ? getHikeAttendanceCount(hike) : '—'}</strong>명 참가</div>
        </div>
        <button type="button" class="btn attendance-toggle ${joined ? 'joined' : ''}"
          data-attendance-toggle="${escapeHtml(hike.id)}" aria-pressed="${joined}"
          ${user && (!ready || busy) ? 'disabled' : ''}>
          ${!user ? '로그인 후 참가' : busy ? '저장 중…' : joined ? '✓ 참가 중 · 취소' : '＋ 참가하기'}
        </button>
      </div>
      <p class="attendance-hint">참가 버튼을 누르면 인원에 추가됩니다. 다시 누르면 취소됩니다.</p>
      ${loadError ? '<p class="rsvp-reply-error">참가 현황을 불러오지 못했습니다. <button type="button" class="action-btn" data-attendance-retry>다시 시도</button></p>' : ''}
      <div class="attendance-people"><h4>참가자 명단</h4>
        <div class="attendance-chips">${ready ? people.map(p => {
          const label = `${escapeHtml(p.nickname)}${p.guest ? ' <b class="attendance-guest">+1</b>' : ''}`;
          return isMyPerson(p, user, uid)
            ? `<button type="button" class="attendance-chip me" data-attendance-guest="${escapeHtml(hike.id)}" aria-pressed="${p.guest}" title="비회원 동반 1명 추가 또는 취소" ${busy ? 'disabled' : ''}>${label}</button>`
            : `<span class="attendance-chip">${label}</span>`;
        }).join('') || '<span class="attendance-empty">아직 참가자가 없습니다.</span>' : '<span class="attendance-empty">참가 현황을 불러오는 중입니다.</span>'}</div>
        ${joined ? '<p class="attendance-guest-hint">내 이름을 누르면 비회원 동반 1명을 추가하거나 취소할 수 있습니다.</p>' : ''}
      </div>
      <p class="attendance-status" role="status">${escapeHtml(notices.get(hike.id) || '')}</p>
    </section>`;
  };

  function threadRows(hike) {
    return hikeRecords(hike.id).filter(r => window.hasRsvpAttendanceReplies && hasRsvpAttendanceReplies(r.ownerUid));
  }

  window.renderHikeAttendanceThreads = function(hike) {
    return threadRows(hike).map(r => `<div class="rsvp-item">
      <div class="rsvp-item-head"><span class="rsvp-author">${escapeHtml(r.nickname)}</span>
        <span class="rsvp-time">${r.attending ? '참가 중' : '참가 취소'}</span>
        ${r.attending ? renderRsvpRootReplyToggle(r.ownerUid, r.ownerUid) : ''}</div>
      ${renderRsvpReplyArea(r.ownerUid, !!getCurrentUser() && r.attending, r.ownerUid)}
    </div>`).join('');
  };

  window.refreshHikeAttendanceThreads = function() {
    const id = window.currentDetailHikeId;
    const hike = hikesState.find(h => h.id === id);
    const container = document.querySelector('[data-attendance-threads]');
    if (!hike || !container) return;
    const signature = JSON.stringify([!!getCurrentUser(), threadRows(hike).map(r => [r.ownerUid, r.nickname, r.attending])]);
    if (container.dataset.signature === signature) return;
    container.dataset.signature = signature;
    container.innerHTML = renderHikeAttendanceThreads(hike);
    if (window.paintRsvpReplies) paintRsvpReplies();
  };

  function refreshPanel() {
    const hike = hikesState.find(h => h.id === window.currentDetailHikeId);
    const panel = document.querySelector('[data-hike-attendance]');
    if (hike && panel && panel.dataset.hikeAttendance === hike.id) panel.outerHTML = renderHikeAttendance(hike);
    if (window.refreshHikeAttendanceThreads) refreshHikeAttendanceThreads();
  }

  window.startHikeAttendanceSync = function() {
    if (unsubscribe) unsubscribe();
    ready = false;
    loadError = false;
    unsubscribe = db.collection('hikeAttendance').onSnapshot(snapshot => {
      const next = new Map();
      snapshot.forEach(doc => {
        const r = doc.data();
        if (!next.has(r.hikeId)) next.set(r.hikeId, []);
        next.get(r.hikeId).push(r);
      });
      records = next;
      ready = true;
      loadError = false;
      renderHikes();
      refreshPanel();
    }, err => {
      console.error('참가 현황 동기화 실패:', err);
      ready = false;
      loadError = true;
      refreshPanel();
    });
  };

  document.addEventListener('click', async event => {
    if (event.target.closest('[data-attendance-retry]')) { startHikeAttendanceSync(); return; }
    const button = event.target.closest('[data-attendance-toggle], [data-attendance-guest]');
    if (!button) return;
    const user = getCurrentUser();
    const uid = getCurrentUid();
    if (!user || !uid) { openAuthModal(false); return; }
    const guestAction = !!button.dataset.attendanceGuest;
    const id = button.dataset.attendanceGuest || button.dataset.attendanceToggle;
    const hike = hikesState.find(h => h.id === id);
    if (!hike || !ready || pending.has(id)) return;
    const person = getHikeAttendance(hike).find(p => isMyPerson(p, user, uid));
    const joined = !!person;
    if (guestAction && !joined) return;
    const attending = guestAction ? true : !joined;
    const guest = guestAction ? !person.guest : false;
    pending.add(id);
    notices.delete(id);
    refreshPanel();
    try {
      await db.collection('hikeAttendance').doc(id + '_' + uid).set({
        hikeId: id, ownerUid: uid, nickname: user, attending, guest,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      notices.set(id, guestAction
        ? (guest ? '비회원 동반 1명이 추가되었습니다.' : '비회원 동반이 취소되었습니다.')
        : (joined ? '참가 신청이 취소되었습니다.' : '참가 신청이 완료되었습니다.'));
    } catch (err) {
      console.error('참가 신청 변경 실패:', err);
      notices.set(id, `참가 신청을 변경하지 못했습니다. (${err.code || err.message})`);
    } finally {
      pending.delete(id);
      refreshPanel();
    }
  });
})();
