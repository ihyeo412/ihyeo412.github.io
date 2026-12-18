(() => {
  let hikeId = null;
  let unsubscribe = null;
  let replies = [];
  let loadError = false;

  window.renderRsvpReplyArea = function(rsvpId, signedIn) {
    const id = escapeHtml(String(rsvpId));
    return `<div class="rsvp-replies">
      <div class="rsvp-replies-list" data-rsvp-replies="${id}" aria-live="polite"></div>
      ${signedIn ? `<details class="rsvp-reply-compose">
        <summary>답글 달기</summary>
        <form data-rsvp-reply-form data-rsvp-id="${id}">
          <textarea name="reply" rows="2" maxlength="1000" required
            placeholder="이 참가 신청에 대한 답글을 입력하세요"></textarea>
          <button type="submit" class="btn btn-solid btn-sm">답글 등록</button>
        </form>
      </details>` : ''}
    </div>`;
  };

  function paintReplies() {
    document.querySelectorAll('[data-rsvp-replies]').forEach(container => {
      const items = replies.filter(r => String(r.rsvpId) === container.dataset.rsvpReplies);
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
    const index = (hike && hike.rsvps || []).findIndex(r => String(r.id) === form.dataset.rsvpId);
    if (index < 0) { alert('참가 신청을 찾을 수 없습니다.'); return; }
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await db.collection('hikes').doc(id).collection('rsvpReplies').add({
        rsvpId: hike.rsvps[index].id, rsvpIndex: index, ownerUid: uid, authorName, text,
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
