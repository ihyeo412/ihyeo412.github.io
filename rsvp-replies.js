(() => {
  let hikeId = null;
  let unsubscribe = null;
  let replies = [];
  let loadError = false;

  window.renderRsvpReplyArea = function(rsvpId, signedIn, attendeeUid = null) {
    const id = escapeHtml(String(attendeeUid || rsvpId));
    const target = escapeHtml(attendeeUid ? 'a:' + attendeeUid : 'l:' + rsvpId);
    return `<div class="rsvp-replies">
      <div class="rsvp-replies-list" data-rsvp-replies="${target}" aria-live="polite"></div>
      ${signedIn ? `<details class="rsvp-reply-compose">
        <summary>답글 달기</summary>
        <form data-rsvp-reply-form ${attendeeUid ? `data-attendee-uid="${id}"` : `data-rsvp-id="${id}"`}>
          <textarea name="reply" rows="2" maxlength="1000" required
            placeholder="이 참가 신청에 대한 답글을 입력하세요"></textarea>
          <button type="submit" class="btn btn-solid btn-sm">답글 등록</button>
        </form>
      </details>` : ''}
    </div>`;
  };

  function paintReplies() {
    document.querySelectorAll('[data-rsvp-replies]').forEach(container => {
      const items = replies.filter(r => (r.rsvpIndex === -1 ? 'a:' : 'l:') + r.rsvpId === container.dataset.rsvpReplies);
      if (loadError) {
        container.innerHTML = '<p class="rsvp-reply-error">답글을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>';
        return;
      }
      container.innerHTML = items.map(reply => {
        const date = reply.createdAt && typeof reply.createdAt.toDate === 'function'
          ? reply.createdAt.toDate() : null;
        const own = !!getCurrentUid() && reply.ownerUid === getCurrentUid();
        return `<div class="rsvp-reply-item">
          <div class="rsvp-reply-head">
            <strong>${escapeHtml(reply.authorName)}</strong>
            ${date ? `<span class="rsvp-time">${escapeHtml(formatRsvpTime(date))}</span>` : ''}
            ${reply.editedAt ? '<span class="rsvp-edited">(수정됨)</span>' : ''}
            <span class="rsvp-reply-actions">
              ${own ? `<button type="button" class="action-btn" data-reply-action="edit" data-reply-id="${escapeHtml(reply.id)}">수정</button>` : ''}
              ${own || isAdmin() ? `<button type="button" class="action-btn delete" data-reply-action="delete" data-reply-id="${escapeHtml(reply.id)}">삭제</button>` : ''}
            </span>
          </div>
          <div class="rsvp-reply-text">${escapeHtml(reply.text)}</div>
        </div>`;
      }).join('');
    });
  }

  window.paintRsvpReplies = paintReplies;
  window.hasRsvpAttendanceReplies = uid => replies.some(r => r.rsvpIndex === -1 && r.rsvpId === uid);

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
      form.closest('details').open = false;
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
        await ref.delete();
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
      if (key) people.set(key, { nickname: String(r.username).trim(), uid: null });
    });
    hikeRecords(hike.id).forEach(r => {
      const key = nameKey(r.nickname);
      if (!key) return;
      if (r.attending === true) people.set(key, { nickname: r.nickname, uid: r.ownerUid });
      else people.delete(key);
    });
    return [...people.values()];
  };

  window.renderHikeAttendance = function(hike) {
    const people = getHikeAttendance(hike);
    const user = getCurrentUser();
    const joined = !!user && people.some(p => nameKey(p.nickname) === nameKey(user));
    const busy = pending.has(hike.id);
    return `<section class="rsvp-section attendance-panel" data-hike-attendance="${escapeHtml(hike.id)}">
      <div class="attendance-top">
        <div><h3>참가 신청</h3>
          <div class="attendance-count" aria-live="polite"><strong>${ready ? people.length : '—'}</strong>명 참가</div>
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
        <div class="attendance-chips">${ready ? people.map(p => `<span class="attendance-chip ${user && nameKey(p.nickname) === nameKey(user) ? 'me' : ''}">${escapeHtml(p.nickname)}</span>`).join('') || '<span class="attendance-empty">아직 참가자가 없습니다.</span>' : '<span class="attendance-empty">참가 현황을 불러오는 중입니다.</span>'}</div>
      </div>
      <p class="attendance-status" role="status">${escapeHtml(notices.get(hike.id) || '')}</p>
    </section>`;
  };

  function threadRows(hike) {
    return hikeRecords(hike.id).filter(r => r.attending || (window.hasRsvpAttendanceReplies && hasRsvpAttendanceReplies(r.ownerUid)));
  }

  window.renderHikeAttendanceThreads = function(hike) {
    return threadRows(hike).map(r => `<div class="rsvp-item">
      <div class="rsvp-item-head"><span class="rsvp-author">${escapeHtml(r.nickname)}</span>
        <span class="rsvp-time">${r.attending ? '참가 중' : '참가 취소'}</span></div>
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
    const button = event.target.closest('[data-attendance-toggle]');
    if (!button) return;
    const user = getCurrentUser();
    const uid = getCurrentUid();
    if (!user || !uid) { openAuthModal(false); return; }
    const id = button.dataset.attendanceToggle;
    const hike = hikesState.find(h => h.id === id);
    if (!hike || !ready || pending.has(id)) return;
    const joined = getHikeAttendance(hike).some(p => nameKey(p.nickname) === nameKey(user));
    pending.add(id);
    notices.delete(id);
    refreshPanel();
    try {
      await db.collection('hikeAttendance').doc(id + '_' + uid).set({
        hikeId: id, ownerUid: uid, nickname: user, attending: !joined,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      notices.set(id, joined ? '참가 신청이 취소되었습니다.' : '참가 신청이 완료되었습니다.');
    } catch (err) {
      console.error('참가 신청 변경 실패:', err);
      notices.set(id, `참가 신청을 변경하지 못했습니다. (${err.code || err.message})`);
    } finally {
      pending.delete(id);
      refreshPanel();
    }
  });
})();
