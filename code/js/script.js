/* script.js - page-specific behaviour for ALAGALERTO.
   Depends on common.js (window.Alagalerto). */
(function () {
    'use strict';

    const A = window.Alagalerto;
    const { $, $$, el, api } = A;
    const params = new URLSearchParams(window.location.search);

    const statusClass = (status) => 'status-' + String(status || '').toLowerCase().replace(/\s+/g, '-');
    const typeEmoji = (type) => ({ Dog: '🐶', Cat: '🐱' }[type] || '🐾');

    // ================================================================= NEWS
    const categoryClass = (c) => 'cat-' + String(c || '').toLowerCase().replace(/[^a-z]+/g, '-');

    function timeAgo(sqlDate) {
        const d = new Date(String(sqlDate).replace(' ', 'T') + 'Z');
        const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
        if (mins < 1) return 'Just now';
        if (mins < 60) return `${mins}m`;
        const hrs = Math.round(mins / 60);
        if (hrs < 24) return `${hrs}h`;
        const days = Math.round(hrs / 24);
        if (days < 7) return `${days}d`;
        return A.formatDate(sqlDate);
    }

    // ---- reactions (one per person per post, like a social feed)
    const REACTIONS = [
        { key: 'like', emoji: '👍', label: 'Like' },
        { key: 'love', emoji: '❤️', label: 'Love' },
        { key: 'care', emoji: '🥰', label: 'Care' },
        { key: 'haha', emoji: '😂', label: 'Haha' },
        { key: 'wow', emoji: '😮', label: 'Wow' },
        { key: 'sad', emoji: '😢', label: 'Sad' },
        { key: 'angry', emoji: '😡', label: 'Angry' },
    ];
    const reactionOf = (key) => REACTIONS.find((r) => r.key === key);
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

    function needLogin() {
        const here = window.location.pathname + window.location.search;
        window.location.href = `/login.html?next=${encodeURIComponent(here)}`;
    }

    async function sharePost(p) {
        const url = new URL(`news.html?id=${p.id}`, window.location.href).href;
        if (navigator.share) {
            try { await navigator.share({ title: p.title, url }); return; } catch (err) {
                if (err && err.name === 'AbortError') return;
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            A.toast('Link copied. Paste it anywhere to share.');
        } catch (_) {
            window.prompt('Copy this link to share the post:', url);
        }
    }

    /**
     * Reaction summary + React / Comment / Share buttons.
     * `onComment` runs when Comment is pressed (the full post focuses the box;
     * cards link to the post's comments instead).
     */
    function engagementBar(p, onComment) {
        const state = {
            reactions: { ...(p.reactions || {}) },
            total: p.reaction_total || 0,
            mine: p.my_reaction || null,
            comments: p.comment_count || 0,
        };
        const icons = el('span', { class: 'reaction-icons', 'aria-hidden': 'true' });
        const countText = el('span', { class: 'reaction-count' });
        const summary = el('span', { class: 'reaction-summary' }, icons, countText);
        const commentCount = el('a', { href: `news.html?id=${p.id}#comments`, class: 'comment-count' });
        const reactBtn = el('button', { type: 'button', class: 'engage-btn react-btn' });
        const picker = el('div', { class: 'react-picker', role: 'group', 'aria-label': 'Choose a reaction' },
            ...REACTIONS.map((r) => el('button', {
                type: 'button', class: 'react-option', 'data-reaction': r.key, title: r.label, 'aria-label': r.label,
            }, el('span', { class: 'react-emoji', text: r.emoji }), el('span', { class: 'react-tip', text: r.label }))));
        const wrap = el('div', { class: 'react-wrap' }, reactBtn, picker);

        function render() {
            const top = Object.entries(state.reactions).filter(([, n]) => n > 0)
                .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => reactionOf(k));
            icons.replaceChildren(...top.map((r) => el('span', { class: 'reaction-icon', text: r.emoji })));
            const others = state.total - (state.mine ? 1 : 0);
            countText.textContent = !state.total ? '' : state.mine
                ? (others ? `You and ${plural(others, 'other')}` : 'You') : String(state.total);
            summary.title = Object.entries(state.reactions).filter(([, n]) => n > 0)
                .map(([k, n]) => `${reactionOf(k).emoji} ${reactionOf(k).label} ${n}`).join('\n');
            summary.classList.toggle('hidden', !state.total);
            commentCount.textContent = state.comments ? plural(state.comments, 'comment') : '';
            commentCount.classList.toggle('hidden', !state.comments);
            const mine = reactionOf(state.mine);
            reactBtn.replaceChildren(
                el('span', { class: 'engage-icon', 'aria-hidden': 'true', text: mine ? mine.emoji : '👍' }),
                mine ? mine.label : 'Like');
            reactBtn.className = `engage-btn react-btn${mine ? ` reacted reacted-${mine.key}` : ''}`;
            reactBtn.setAttribute('aria-pressed', String(!!mine));
            reactBtn.setAttribute('aria-label', mine ? `${mine.label} (press to remove your reaction)` : 'Like');
            $$('.react-option', picker).forEach((b) => b.classList.toggle('chosen', b.dataset.reaction === state.mine));
        }

        async function setReaction(key) {
            if (!A.user) { needLogin(); return; }
            const before = { ...state, reactions: { ...state.reactions } };
            // optimistic update, so it feels instant
            if (state.mine) { state.reactions[state.mine] -= 1; state.total -= 1; }
            if (key) { state.reactions[key] = (state.reactions[key] || 0) + 1; state.total += 1; }
            state.mine = key;
            render();
            closePicker();
            if (key) reactBtn.classList.add('pop');
            try {
                const res = await api.post(`/api/news/${p.id}/react`, { reaction: key });
                Object.assign(state, { reactions: res.reactions, total: res.reaction_total, mine: res.my_reaction });
                render();
            } catch (err) {
                Object.assign(state, before);
                render();
                if (err.status === 401) needLogin(); else A.toast(err.message, 'error');
            }
        }

        // picker: hover (desktop), long-press (touch), or Tab into it (keyboard)
        let openTimer = null;
        let closeTimer = null;
        let longPressed = false;
        const openPicker = () => { clearTimeout(closeTimer); wrap.classList.add('picker-open'); };
        function closePicker() { clearTimeout(openTimer); wrap.classList.remove('picker-open'); }
        wrap.addEventListener('mouseenter', () => { clearTimeout(closeTimer); openTimer = setTimeout(openPicker, 450); });
        wrap.addEventListener('mouseleave', () => { clearTimeout(openTimer); closeTimer = setTimeout(closePicker, 300); });
        reactBtn.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'touch') return;
            longPressed = false;
            openTimer = setTimeout(() => { longPressed = true; openPicker(); }, 450);
        });
        reactBtn.addEventListener('pointerup', () => clearTimeout(openTimer));
        reactBtn.addEventListener('contextmenu', (e) => { if (wrap.classList.contains('picker-open')) e.preventDefault(); });
        reactBtn.addEventListener('click', () => {
            if (longPressed) { longPressed = false; return; }
            setReaction(state.mine ? null : 'like');
        });
        reactBtn.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowUp') { e.preventDefault(); openPicker(); picker.querySelector('button').focus(); }
        });
        picker.addEventListener('click', (e) => {
            const opt = e.target.closest('.react-option');
            if (opt) setReaction(state.mine === opt.dataset.reaction ? null : opt.dataset.reaction);
        });
        picker.addEventListener('keydown', (e) => {
            const opts = $$('.react-option', picker);
            const i = opts.indexOf(document.activeElement);
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault();
                opts[(i + (e.key === 'ArrowRight' ? 1 : opts.length - 1)) % opts.length].focus();
            } else if (e.key === 'Escape') { closePicker(); reactBtn.focus(); }
        });
        wrap.addEventListener('focusout', (e) => { if (!wrap.contains(e.relatedTarget)) closePicker(); });
        reactBtn.addEventListener('animationend', () => reactBtn.classList.remove('pop'));

        const commentBtn = onComment
            ? el('button', { type: 'button', class: 'engage-btn', onclick: onComment },
                el('span', { class: 'engage-icon', 'aria-hidden': 'true', text: '💬' }), 'Comment')
            : el('a', { href: `news.html?id=${p.id}#comments`, class: 'engage-btn' },
                el('span', { class: 'engage-icon', 'aria-hidden': 'true', text: '💬' }), 'Comment');
        const shareBtn = el('button', { type: 'button', class: 'engage-btn', onclick: () => sharePost(p) },
            el('span', { class: 'engage-icon', 'aria-hidden': 'true', text: '↗' }), 'Share');

        const bar = el('div', { class: 'engage' },
            el('div', { class: 'engage-summary' }, summary, commentCount),
            el('div', { class: 'engage-actions' }, wrap, commentBtn, shareBtn));
        bar.setCommentCount = (n) => { state.comments = n; render(); };
        render();
        return bar;
    }

    /** A news card, used on the home page and the News page. */
    function newsCard(p) {
        const href = `news.html?id=${p.id}`;
        return el('article', { class: 'news-card' },
            el('a', { href, class: 'news-cover', tabindex: '-1', 'aria-hidden': 'true' },
                p.cover_url ? el('img', { src: p.cover_url, alt: '', loading: 'lazy' })
                    : el('span', { class: 'news-cover-empty', text: '🐾' })),
            el('div', { class: 'news-card-body' },
                el('span', { class: `news-category ${categoryClass(p.category)}`, text: p.category }),
                el('h3', {}, el('a', { href, text: p.title })),
                el('p', { class: 'news-date', text: A.formatDate(p.published_at) }),
                el('p', { class: 'news-excerpt', text: p.excerpt }),
                el('a', { href, class: 'view-link', text: 'Read more →', 'aria-label': `Read more: ${p.title}` })),
            engagementBar(p));
    }

    // ================================================================ PEOPLE
    const ROLE_LABEL = { admin: 'Admin', volunteer: 'Verified Volunteer', user: 'Community Member' };
    const initialsOf = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    const monthYear = (sqlDate) => new Date(String(sqlDate).replace(' ', 'T') + 'Z')
        .toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

    function fillAvatar(node, name, url) {
        node.classList.toggle('has-photo', !!url);
        node.replaceChildren(url ? el('img', { src: url, alt: '' }) : initialsOf(name));
    }

    function pagePeople() {
        const searchView = $('#people-search-view');
        const personView = $('#person-view');
        const form = $('#people-form');
        const input = $('#people-q');
        const grid = $('#people-grid');
        const status = $('#people-status');
        const errorBox = $('#people-error');
        let page = 1;
        let timer = null;
        let seq = 0;

        function personCard(p) {
            const avatar = el('span', { class: 'profile-avatar person-card-avatar', 'aria-hidden': 'true' });
            fillAvatar(avatar, p.name, p.avatar_url);
            return el('a', { href: `people.html?id=${p.id}`, class: 'person-card' },
                avatar,
                el('span', { class: 'person-card-text' },
                    el('strong', { text: p.name + (p.is_me ? ' (you)' : '') }),
                    el('span', { class: `role-pill role-${p.role}`, text: ROLE_LABEL[p.role] || 'Member' }),
                    el('span', { class: 'person-card-since', text: `Member since ${monthYear(p.member_since)}` })));
        }

        async function search() {
            const q = input.value.trim();
            const mine = ++seq;
            errorBox.classList.add('hidden');
            if (q.length < 2) {
                grid.replaceChildren();
                $('#people-pager').classList.add('hidden');
                status.textContent = q ? 'Keep typing: at least 2 letters.' : 'Search for volunteers, rescuers and other members by name.';
                window.history.replaceState(null, '', 'people.html');
                return;
            }
            status.textContent = 'Searching…';
            try {
                const res = await api.get(`/api/users/search?${new URLSearchParams({ q, page })}`);
                if (mine !== seq) return;          // a newer search already started
                grid.replaceChildren(...res.people.map(personCard));
                status.textContent = res.total
                    ? `${res.total} ${res.total === 1 ? 'person' : 'people'} found for “${q}”`
                    : `No one found for “${q}”. Some members keep their profile private.`;
                $('#people-pager').classList.toggle('hidden', res.pages <= 1);
                $('#people-info').textContent = `Page ${res.page} of ${res.pages}`;
                $('#people-prev').disabled = res.page <= 1;
                $('#people-next').disabled = res.page >= res.pages;
                window.history.replaceState(null, '', `people.html?q=${encodeURIComponent(q)}`);
            } catch (err) {
                if (mine !== seq) return;
                status.textContent = '';
                errorBox.textContent = err.message;
                errorBox.classList.remove('hidden');
            }
        }

        input.addEventListener('input', () => {
            clearTimeout(timer);
            page = 1;
            timer = setTimeout(search, 250);
        });
        form.addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(timer); page = 1; search(); });
        $('#people-prev').addEventListener('click', () => { page -= 1; search(); });
        $('#people-next').addEventListener('click', () => { page += 1; search(); });

        // a rescue report or a news article, drawn like a Community Reports card
        function postCard(post) {
            const pin = el('span', { class: 'meta-icon meta-pin', 'aria-hidden': 'true' });
            const clock = el('span', { class: 'meta-icon meta-clock', 'aria-hidden': 'true' });
            if (post.kind === 'news') {
                const href = `news.html?id=${post.id}`;
                return el('article', { class: 'community-card' },
                    el('span', { class: `report-pill news-category ${categoryClass(post.category)}`, text: post.category }),
                    el('a', { href, class: 'report-photo', tabindex: '-1', 'aria-hidden': 'true' },
                        post.cover ? el('img', { src: post.cover, alt: '', loading: 'lazy' })
                            : el('span', { class: 'report-photo-empty', text: '📰' })),
                    el('h3', {}, el('a', { href, text: post.title })),
                    el('p', { class: 'report-meta' }, clock, `Posted ${timeAgo(post.created_at)}`),
                    el('a', { href, class: 'view-link', text: 'Read →' }));
            }
            const title = post.condition === 'Other urgent situation' ? 'Other Urgent Situation'
                : `${post.condition} ${post.animal_type}`;
            const href = `track.html?number=${encodeURIComponent(post.report_number)}`;
            return el('article', { class: 'community-card' },
                el('span', { class: `report-pill ${statusClass(post.status)}`, text: post.status }),
                el('a', { href, class: 'report-photo', tabindex: '-1', 'aria-hidden': 'true' },
                    post.photo ? el('img', { src: post.photo, alt: '', loading: 'lazy' })
                        : el('span', { class: 'report-photo-empty', text: typeEmoji(post.animal_type) })),
                el('h3', {}, el('a', { href, text: post.animal_name ? `${title}: ${post.animal_name}` : title })),
                el('p', { class: 'report-meta' }, pin, post.location),
                el('p', { class: 'report-meta' }, clock, `Reported ${timeAgo(post.created_at)}`),
                el('a', { href, class: 'view-link', text: 'View Details →' }));
        }

        async function showPerson(id) {
            searchView.classList.add('hidden');
            try {
                const { person: p } = await api.get(`/api/users/${encodeURIComponent(id)}`);
                document.title = `${p.name} - ALAGALERTO`;
                fillAvatar($('#person-avatar'), p.name, p.avatar_url);
                $('#person-name').textContent = p.name + (p.is_me ? ' (you)' : '');
                const role = $('#person-role');
                role.textContent = ROLE_LABEL[p.role] || 'Member';
                role.className = `role-pill role-${p.role}`;
                $('#person-since').textContent = `Member since ${monthYear(p.member_since)}`;
                $('#person-private').classList.toggle('hidden', !(p.is_me && !p.public_profile));
                $('#person-comments').textContent = p.comment_count;
                $('#person-reactions').textContent = p.reaction_count;
                $('#person-pet-count').textContent = p.pets.length;
                $('#person-post-count').textContent = p.post_count;
                const first = p.is_me ? 'You' : p.name.split(' ')[0];
                const whose = p.is_me ? 'Your' : `${first}’s`;
                $('#person-pets-title').textContent = `${whose} pets`;
                $('#person-posts-title').textContent = `${whose} posts`;
                $('#person-pets').replaceChildren(...(p.pets.length
                    ? p.pets.map((pet) => el('div', { class: 'person-pet' },
                        el('span', { class: 'pet-avatar', 'aria-hidden': 'true', text: typeEmoji(pet.animal_type) }),
                        el('span', { class: 'person-pet-text' },
                            el('strong', { text: pet.name }),
                            el('span', { text: `${pet.animal_type} · ${pet.animal_age}` }))))
                    : [el('p', { class: 'comment-empty', text: `${p.is_me ? 'You haven’t' : `${first} hasn’t`} added any pets yet.` })]));
                $('#person-reports-hidden').classList.toggle('hidden', !(p.is_me && p.reports_hidden));
                $('#person-posts').replaceChildren(...(p.posts.length
                    ? p.posts.map(postCard)
                    : [el('p', { class: 'comment-empty community-empty', text: `${p.is_me ? 'You haven’t' : `${first} hasn’t`} posted anything yet.` })]));
                $('#person-recent').replaceChildren(...(p.recent_comments.length
                    ? p.recent_comments.map((c) => el('li', {},
                        el('p', { class: 'person-comment-text', text: c.body }),
                        el('p', { class: 'person-comment-meta' }, 'On ',
                            el('a', { href: `news.html?id=${c.post_id}#comments`, text: c.post_title }),
                            ` · ${timeAgo(c.created_at)}`)))
                    : [el('li', { class: 'comment-empty', text: `${p.is_me ? 'You haven’t' : `${p.name.split(' ')[0]} hasn’t`} commented on any news yet.` })]));
                personView.classList.remove('hidden');
                personView.focus();
            } catch (err) {
                searchView.classList.remove('hidden');
                errorBox.textContent = err.message;
                errorBox.classList.remove('hidden');
            }
        }

        // came from a search? "Back" returns to it
        if (document.referrer.includes('people.html?q=')) $('#person-back').href = document.referrer;

        const id = params.get('id');
        if (id && /^\d+$/.test(id)) {
            showPerson(id);
        } else {
            input.value = params.get('q') || '';
            if (input.value) search();
            input.focus();
        }
    }

    // ---- comments on the full post
    function setupComments(p, bar) {
        const section = $('#comments');
        const list = $('#comment-list');
        const form = $('#comment-form');
        const box = $('#comment-body');
        const more = $('#more-comments');
        let page = 1;

        const avatarFor = (name, url) => el('span', { class: 'comment-avatar', 'aria-hidden': 'true' },
            url ? el('img', { src: url, alt: '' })
                : name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase());

        function commentItem(c) {
            const likeCount = el('span', { class: 'comment-like-count' });
            const likeBtn = el('button', { type: 'button', class: 'comment-action' });
            const paintLike = () => {
                likeBtn.textContent = 'Like';
                likeBtn.classList.toggle('liked', c.liked_by_me);
                likeBtn.setAttribute('aria-pressed', String(c.liked_by_me));
                likeCount.replaceChildren(...(c.like_count ? [el('span', { 'aria-hidden': 'true', text: '👍' }), ` ${c.like_count}`] : []));
                likeCount.classList.toggle('hidden', !c.like_count);
            };
            likeBtn.addEventListener('click', async () => {
                if (!A.user) { needLogin(); return; }
                c.liked_by_me = !c.liked_by_me;
                c.like_count += c.liked_by_me ? 1 : -1;
                paintLike();
                try {
                    const res = await api.post(`/api/news/comments/${c.id}/like`);
                    c.liked_by_me = res.liked;
                    c.like_count = res.like_count;
                } catch (err) {
                    c.liked_by_me = !c.liked_by_me;
                    c.like_count += c.liked_by_me ? 1 : -1;
                    A.toast(err.message, 'error');
                }
                paintLike();
            });
            paintLike();

            const role = { admin: 'Admin', volunteer: 'Volunteer' }[c.author_role];
            const item = el('li', { class: 'comment' },
                avatarFor(c.author, c.author_avatar),
                el('div', { class: 'comment-main' },
                    el('div', { class: 'comment-bubble' },
                        el('span', { class: 'comment-author' },
                            c.author_id ? el('a', { href: `people.html?id=${c.author_id}`, text: c.author }) : c.author,
                            role ? el('span', { class: 'comment-role', text: role }) : null),
                        el('p', { class: 'comment-text', text: c.body }),
                        likeCount),
                    el('div', { class: 'comment-meta' },
                        el('time', { datetime: c.created_at, title: A.formatDate(c.created_at, true), text: timeAgo(c.created_at) }),
                        likeBtn,
                        c.can_delete ? el('button', {
                            type: 'button', class: 'comment-action comment-delete', text: 'Delete',
                            onclick: async () => {
                                if (!window.confirm('Delete this comment?')) return;
                                try {
                                    const res = await api.del(`/api/news/comments/${c.id}`);
                                    item.remove();
                                    bar.setCommentCount(res.comment_count);
                                    if (!list.children.length) list.replaceChildren(emptyNote());
                                } catch (err) { A.toast(err.message, 'error'); }
                            },
                        }) : null)));
            return item;
        }

        const emptyNote = () => el('li', { class: 'comment-empty', text: 'No comments yet. Be the first to say something!' });

        async function load(reset) {
            if (reset) page = 1;
            try {
                const res = await api.get(`/api/news/${p.id}/comments?page=${page}`);
                const items = res.comments.map(commentItem);
                if (reset) list.replaceChildren(...(items.length ? items : [emptyNote()]));
                else list.append(...items);
                more.classList.toggle('hidden', res.page >= res.pages);
            } catch (err) {
                list.replaceChildren(el('li', { class: 'comment-empty', text: err.message }));
            }
        }

        more.addEventListener('click', () => { page += 1; load(false); });

        A.sessionReady.then((data) => {
            const me = data.authenticated ? data.user : null;
            form.classList.toggle('hidden', !me);
            $('#comment-login').classList.toggle('hidden', !!me);
            $('#comment-login-link').href = `login.html?next=${encodeURIComponent(`/news.html?id=${p.id}#comments`)}`;
            if (me) $('#comment-me').replaceWith(Object.assign(avatarFor(me.full_name, me.avatar_url), { id: 'comment-me' }));
        });

        box.addEventListener('input', () => {
            box.style.height = 'auto';
            box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
            $('#comment-post').disabled = !box.value.trim();
        });
        box.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
        });
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const text = box.value.trim();
            if (!text) return;
            const btn = $('#comment-post');
            A.setLoading(btn, true, 'Posting…');
            try {
                const res = await api.post(`/api/news/${p.id}/comments`, { body: text });
                box.value = '';
                box.style.height = '';
                const empty = list.querySelector('.comment-empty');
                if (empty) empty.remove();
                list.prepend(commentItem(res.comment));
                bar.setCommentCount(res.comment_count);
            } catch (err) {
                if (err.status === 401) needLogin(); else A.toast(err.message, 'error');
            } finally {
                A.setLoading(btn, false);
                btn.disabled = !box.value.trim();
            }
        });

        section.classList.remove('hidden');
        load(true);
        return () => { if (A.user) box.focus(); else needLogin(); };
    }

    function pageHome() {
        const section = $('#home-news');
        api.get('/api/news?limit=3').then((res) => {
            if (!res.posts.length) return;            // no posts yet: keep the section hidden
            $('#home-news-grid').replaceChildren(...res.posts.map(newsCard));
            section.classList.remove('hidden');
        }).catch(() => { /* news is optional on the home page */ });
    }

    function pageNews() {
        const listView = $('#news-list-view');
        const article = $('#news-article');
        const errorBox = $('#news-error');
        const grid = $('#news-grid');
        const chips = $('#news-categories');
        let page = 1;
        let category = '';

        function showError(message) {
            errorBox.textContent = message;
            errorBox.classList.remove('hidden');
        }

        async function loadList() {
            errorBox.classList.add('hidden');
            grid.setAttribute('aria-busy', 'true');
            try {
                const qs = new URLSearchParams({ page });
                if (category) qs.set('category', category);
                const res = await api.get(`/api/news?${qs}`);
                if (chips.children.length === 1) {
                    res.categories.forEach((c) => chips.append(
                        el('button', { type: 'button', class: 'chip', 'data-category': c, 'aria-pressed': 'false', text: c })));
                }
                grid.replaceChildren(...(res.posts.length ? res.posts.map(newsCard)
                    : [el('div', { class: 'empty-state community-empty' },
                        el('p', { text: category ? `No ${category} posts yet.` : 'No news yet. Check back soon!' }))]));
                $('#news-pager').classList.toggle('hidden', res.pages <= 1);
                $('#news-info').textContent = `Page ${res.page} of ${res.pages}`;
                $('#news-prev').disabled = res.page <= 1;
                $('#news-next').disabled = res.page >= res.pages;
            } catch (err) {
                showError(err.message);
            } finally {
                grid.removeAttribute('aria-busy');
            }
        }

        async function loadPost(id) {
            listView.classList.add('hidden');
            try {
                const { post } = await api.get(`/api/news/${encodeURIComponent(id)}`);
                document.title = `${post.title} - ALAGALERTO`;
                const cat = $('#article-category');
                cat.textContent = post.category;
                cat.className = `news-category ${categoryClass(post.category)}`;
                $('#article-title').textContent = post.title;
                $('#article-meta').textContent = post.status === 'draft'
                    ? 'Draft: only staff can see this post.'
                    : `${A.formatDate(post.published_at)} · by ${post.author}`;
                const cover = $('#article-cover');
                cover.classList.toggle('hidden', !post.cover_url);
                if (post.cover_url) cover.src = post.cover_url;
                $('#article-body').replaceChildren(...post.body.split(/\n\s*\n/).map((para) => el('p', { text: para.trim() })));
                article.classList.remove('hidden');
                if (post.status === 'published') {
                    let focusComment = () => {};
                    const bar = engagementBar(post, () => focusComment());
                    $('#article-engage').replaceChildren(bar);
                    focusComment = setupComments(post, bar);
                }
                if (window.location.hash === '#comments') $('#comments').scrollIntoView();
                else article.focus();
            } catch (err) {
                listView.classList.remove('hidden');
                showError(err.message);
                loadList();
            }
        }

        chips.addEventListener('click', (e) => {
            const chip = e.target.closest('.chip');
            if (!chip) return;
            category = chip.dataset.category;
            page = 1;
            $$('.chip', chips).forEach((c) => {
                c.classList.toggle('active', c === chip);
                c.setAttribute('aria-pressed', String(c === chip));
            });
            loadList();
        });
        $('#news-prev').addEventListener('click', () => { page -= 1; loadList(); });
        $('#news-next').addEventListener('click', () => { page += 1; loadList(); });

        const id = params.get('id');
        if (id && /^\d+$/.test(id)) loadPost(id);
        else loadList();
    }

    // ================================================================ LOGIN
    function pageLogin() {
        const form = $('#login-form');
        const alertBox = $('#login-alert');
        const next = A.safeNext(params.get('next'));

        if (params.get('verified') === '1') A.showAlert(alertBox, 'success', 'Email verified! You can now log in.');
        else if (params.get('verified') === 'invalid') A.showAlert(alertBox, 'error', 'That verification link is invalid or has expired. Log in and request a new one from Settings.');
        else if (params.get('reset') === '1') A.showAlert(alertBox, 'success', 'Password updated. Log in with your new password.');
        else if (params.get('loggedout') === '1') A.showAlert(alertBox, 'info', 'You have been logged out.');
        else if (params.get('deleted') === '1') A.showAlert(alertBox, 'info', 'Your account has been deleted.');
        else if (next) A.showAlert(alertBox, 'info', 'Please log in to continue.');

        try {
            const remembered = sessionStorage.getItem('alagalerto-signup-email');
            if (remembered) {
                form.email.value = remembered;
                sessionStorage.removeItem('alagalerto-signup-email');
                A.showAlert(alertBox, 'success', 'Registration successful! Log in with your new account.');
                form.password.focus();
            }
        } catch (_) { /* storage unavailable */ }

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(form);
            A.showAlert(alertBox, null);
            const email = form.email.value.trim();
            const password = form.password.value;
            let ok = true;
            if (!A.validate.email(email)) { A.fieldError(form.email, 'Please enter a valid email address.'); ok = false; }
            if (!password) { A.fieldError(form.password, 'Please enter your password.'); ok = false; }
            if (!ok) return;

            const btn = $('#login-submit');
            A.setLoading(btn, true, 'Logging in…');
            try {
                await api.post('/api/auth/login', { email, password, remember: form.remember.checked });
                window.location.href = next || '/account.html';
            } catch (err) {
                A.setLoading(btn, false);
                form.password.value = '';
                A.showAlert(alertBox, 'error', err.message);
                form.password.focus();
            }
        });
    }

    // =============================================================== SIGNUP
    function passwordStrength(pw) {
        let score = 0;
        if (pw.length >= 8) score++;
        if (pw.length >= 12) score++;
        if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
        if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
        return pw ? Math.max(1, score) : 0;
    }

    function pageSignup() {
        const form = $('#signup-form');
        const alertBox = $('#signup-alert');
        const bar = $('#strength-bar');

        form.password.addEventListener('input', () => {
            bar.className = 'strength-bar' + (form.password.value ? ` s${passwordStrength(form.password.value)}` : '');
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(form);
            A.showAlert(alertBox, null);
            const data = {
                full_name: form.full_name.value.trim(),
                email: form.email.value.trim(),
                password: form.password.value,
                confirm_password: form.confirm_password.value,
            };
            let ok = true;
            if (data.full_name.length < 2) { A.fieldError(form.full_name, 'Please enter your full name.'); ok = false; }
            if (!A.validate.email(data.email)) { A.fieldError(form.email, 'Please enter a valid email address.'); ok = false; }
            const pwError = A.validate.password(data.password);
            if (pwError) { A.fieldError(form.password, pwError); ok = false; }
            if (!data.confirm_password) { A.fieldError(form.confirm_password, 'Please confirm your password.'); ok = false; }
            else if (data.password !== data.confirm_password) { A.fieldError(form.confirm_password, 'Passwords do not match.'); ok = false; }
            if (!ok) {
                const first = form.querySelector('.is-invalid');
                if (first) first.focus();
                return;
            }

            const btn = $('#signup-submit');
            A.setLoading(btn, true, 'Creating account…');
            try {
                const res = await api.post('/api/auth/signup', data);
                try { sessionStorage.setItem('alagalerto-signup-email', data.email); } catch (_) { /* ignore */ }
                $('#signup-card').classList.add('hidden');
                const panel = $('#signup-success');
                $('#signup-success-text').textContent = res.verification_sent
                    ? `Welcome, ${data.full_name.split(/\s+/)[0]}! We sent a verification link to ${data.email}. You can log in now, and verify your email to unlock sending emails.`
                    : `Welcome, ${data.full_name.split(/\s+/)[0]}! Your account is ready. You can log in now.`;
                panel.classList.remove('hidden');
                panel.focus();
            } catch (err) {
                A.setLoading(btn, false);
                A.applyServerError(form, err, alertBox);
            }
        });
    }

    // ===================================================== FORGOT / RESET
    function pageForgot() {
        const form = $('#forgot-form');
        const alertBox = $('#forgot-alert');
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(form);
            const email = form.email.value.trim();
            if (!A.validate.email(email)) {
                A.fieldError(form.email, 'Please enter a valid email address.');
                return;
            }
            const btn = $('#forgot-submit');
            A.setLoading(btn, true, 'Sending…');
            try {
                const res = await api.post('/api/auth/forgot-password', { email });
                A.showAlert(alertBox, 'success', res.message + ' Check your inbox (and spam folder).');
                form.reset();
            } catch (err) {
                A.applyServerError(form, err, alertBox);
            } finally {
                A.setLoading(btn, false);
            }
        });
    }

    function pageReset() {
        const form = $('#reset-form');
        const alertBox = $('#reset-alert');
        const token = params.get('token') || '';
        // Remove the token from the address bar (it stays in memory).
        if (token) window.history.replaceState(null, '', 'reset-password.html');
        if (!token) {
            A.showAlert(alertBox, 'error', 'This reset link is missing its token. Please request a new link.');
            form.querySelector('button[type="submit"]').disabled = true;
            return;
        }
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(form);
            const password = form.password.value;
            const confirm = form.confirm_password.value;
            const pwError = A.validate.password(password);
            if (pwError) { A.fieldError(form.password, pwError); return; }
            if (password !== confirm) { A.fieldError(form.confirm_password, 'Passwords do not match.'); return; }
            const btn = $('#reset-submit');
            A.setLoading(btn, true, 'Updating…');
            try {
                await api.post('/api/auth/reset-password', { token, password, confirm_password: confirm });
                window.location.href = '/login.html?reset=1';
            } catch (err) {
                A.setLoading(btn, false);
                A.applyServerError(form, err, alertBox);
            }
        });
    }

    // =============================================================== REPORT
    function pageReport() {
        const form = $('#report-form');
        const alertBox = $('#report-alert');
        const photos = $('#photos');
        const previews = $('#photo-previews');
        const MAX_PHOTOS = 5;
        const MAX_SIZE = 5 * 1024 * 1024;
        const TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        const typeOptions = $('.type-options');
        typeOptions.id = 'animal-type-options';
        typeOptions.addEventListener('change', () => A.clearErrors(typeOptions.parentElement));
        let dirty = false;

        form.addEventListener('input', () => { dirty = true; });

        function checkPhotos() {
            const files = Array.from(photos.files);
            if (files.length > MAX_PHOTOS) return `You can upload up to ${MAX_PHOTOS} photos.`;
            for (const f of files) {
                if (!TYPES.includes(f.type)) return `"${f.name}" is not a JPG, PNG, GIF or WEBP image.`;
                if (f.size > MAX_SIZE) return `"${f.name}" is larger than 5 MB.`;
            }
            return '';
        }

        photos.addEventListener('change', () => {
            A.clearErrors(photos.closest('.form-group'));
            previews.replaceChildren();
            const error = checkPhotos();
            if (error) { A.fieldError(photos, error); return; }
            Array.from(photos.files).forEach((f) => {
                const url = URL.createObjectURL(f);
                previews.append(el('img', { src: url, alt: `Preview of ${f.name}`, onload: () => URL.revokeObjectURL(url) }));
            });
        });

        $('#cancel-report').addEventListener('click', () => {
            if (dirty && !window.confirm('Discard this report?')) return;
            window.location.href = 'index.html';
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(form);
            A.showAlert(alertBox, null);
            let ok = true;
            if (!form.animal_type.value) {
                A.fieldError(typeOptions, 'Please choose Cat, Dog or Others.');
                ok = false;
            }
            if (!form.condition.value) { A.fieldError(form.condition, 'Please select the situation.'); ok = false; }
            if (form.location.value.trim().length < 3) { A.fieldError(form.location, 'Please enter where the animal is.'); ok = false; }
            if (form.description.value.trim().length < 10) { A.fieldError(form.description, 'Please describe what happened (at least 10 characters).'); ok = false; }
            const photoError = checkPhotos();
            if (photoError) { A.fieldError(photos, photoError); ok = false; }
            if (!ok) {
                const first = form.querySelector('.is-invalid');
                if (first) (first === typeOptions ? first.querySelector('input') : first).focus();
                return;
            }

            const btn = $('#submit-report');
            A.setLoading(btn, true, 'Submitting…');
            try {
                const res = await api.post('/api/reports', new FormData(form));
                dirty = false;
                $('#new-report-number').textContent = res.report_number;
                $('#track-new-report').href = `track.html?number=${encodeURIComponent(res.report_number)}`;
                $('#report-form-card').classList.add('hidden');
                const panel = $('#report-success');
                panel.classList.remove('hidden');
                panel.focus();
                $('#receipt-note').replaceChildren(
                    'A confirmation has been sent to your ',
                    el('a', { href: 'account.html#inbox', text: 'Alagalerto Inbox' }),
                    res.receipt_email ? ` and to ${res.receipt_email}.` : '. You will also get updates there as volunteers respond.');
                A.setUnread(Number(($('[data-unread]') || {}).textContent || 0) + 1);
                A.toast('Report submitted. Thank you for helping!');
            } catch (err) {
                if (err.status === 401) { window.location.href = '/login.html?next=/report.html'; return; }
                if (err.field === 'animal_type') A.fieldError(typeOptions, err.message);
                else A.applyServerError(form, err, alertBox);
            } finally {
                A.setLoading(btn, false);
            }
        });

        $('#copy-report-number').addEventListener('click', async () => {
            const number = $('#new-report-number').textContent;
            try {
                await navigator.clipboard.writeText(number);
                A.toast('Report number copied.');
            } catch (_) {
                A.toast(`Your report number is ${number}`);
            }
        });

        $('#report-another').addEventListener('click', () => {
            form.reset();
            previews.replaceChildren();
            $('#report-success').classList.add('hidden');
            $('#report-form-card').classList.remove('hidden');
            typeOptions.querySelector('input').focus();
        });
    }

    // ================================================================ TRACK
    function pageTrack() {
        const form = $('#track-search-form');
        const input = $('#track-input');
        const result = $('#track-result');
        const error = $('#track-error');
        const loading = $('#track-loading');

        function setField(name, value) {
            const node = result.querySelector(`[data-field="${name}"]`);
            if (node) node.textContent = value;
        }

        function render(r) {
            setField('report_number', r.report_number);
            setField('animal', `${r.animal_name} (${r.animal_type})`);
            setField('animal_age', r.animal_age);
            setField('condition', r.condition);
            setField('location', r.location);
            setField('status', r.status);
            setField('created_at', A.formatDate(r.created_at));
            setField('description', r.description);
            result.querySelector('[data-field="status"]').className = `status-badge ${statusClass(r.status)}`;

            $('#track-photos').replaceChildren(...r.photos.map((src, i) =>
                el('a', { href: src, target: '_blank', rel: 'noopener' },
                    el('img', { src, alt: `Photo ${i + 1} of the reported animal`, loading: 'lazy' }))));

            $('#track-timeline').replaceChildren(...r.timeline.map((t) =>
                el('div', { class: 'timeline-item' },
                    el('div', { class: 'timeline-date', text: A.formatDate(t.date, true) }),
                    el('div', { class: 'timeline-event', text: t.event }))));
        }

        async function lookup(number) {
            result.classList.add('hidden');
            error.classList.add('hidden');
            A.clearErrors(form);
            loading.classList.remove('hidden');
            try {
                const res = await api.get(`/api/reports/${encodeURIComponent(number)}`);
                render(res.report);
                result.classList.remove('hidden');
                result.focus({ preventScroll: true });
                result.scrollIntoView({ behavior: 'smooth', block: 'start' });
                window.history.replaceState(null, '', `track.html?number=${encodeURIComponent(number)}`);
            } catch (err) {
                $('#track-error-text').textContent = err.message;
                error.classList.remove('hidden');
            } finally {
                loading.classList.add('hidden');
            }
        }

        $('#close-detail').addEventListener('click', () => {
            result.classList.add('hidden');
            window.history.replaceState(null, '', 'track.html');
            grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });

        // ---- community grid
        const grid = $('#community-grid');
        const pager = $('#community-pager');
        const statusSelect = $('#status-filter');
        let page = 1;
        let query = '';
        let timer = null;
        let seq = 0;

        const ago = (sqlDate) => {
            const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
            const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
            if (mins < 1) return 'just now';
            if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
            const hrs = Math.round(mins / 60);
            if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
            const days = Math.round(hrs / 24);
            if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
            return A.formatDate(sqlDate);
        };
        const pin = () => el('span', { class: 'meta-icon meta-pin', 'aria-hidden': 'true' });
        const clock = () => el('span', { class: 'meta-icon meta-clock', 'aria-hidden': 'true' });

        function card(r) {
            const title = `${r.condition === 'Other urgent situation' ? 'Other Urgent Situation' : `${r.condition} ${r.animal_type}`}`;
            const photo = r.photo
                ? el('img', { src: r.photo, alt: `Photo of the reported ${r.animal_type.toLowerCase()}`, loading: 'lazy' })
                : el('div', { class: 'report-photo-empty', 'aria-hidden': 'true', text: typeEmoji(r.animal_type) });
            return el('article', { class: 'community-card' },
                el('span', { class: `report-pill ${statusClass(r.status)}`, text: r.status }),
                el('div', { class: 'report-photo' }, photo),
                el('h2', { text: title }),
                el('p', { class: 'report-meta' }, pin(), r.location),
                el('p', { class: 'report-meta' }, clock(), `Reported ${ago(r.created_at)}`),
                el('button', { type: 'button', class: 'view-link', text: 'View Details →', onclick: () => lookup(r.report_number) }));
        }

        async function loadGrid() {
            const mine = ++seq;
            const qs = new URLSearchParams({ page });
            if (query) qs.set('q', query);
            if (statusSelect.value) qs.set('status', statusSelect.value);
            grid.setAttribute('aria-busy', 'true');
            try {
                const res = await api.get(`/api/reports/community?${qs}`);
                if (mine !== seq) return;
                if (!res.reports.length) {
                    grid.replaceChildren(el('div', { class: 'empty-state community-empty' },
                        el('p', { text: query || statusSelect.value ? 'No reports match your search.' : 'No reports yet. Be the first to help an animal in need.' }),
                        el('a', { href: 'report.html', class: 'btn btn-primary btn-sm', text: 'Report a Pet' })));
                } else {
                    grid.replaceChildren(...res.reports.map(card));
                }
                pager.classList.toggle('hidden', res.pages <= 1);
                $('#community-info').textContent = `Page ${res.page} of ${res.pages} · ${res.total} reports`;
                $('#community-prev').disabled = res.page <= 1;
                $('#community-next').disabled = res.page >= res.pages;
            } catch (err) {
                if (mine === seq) grid.replaceChildren(el('div', { class: 'alert alert-error', text: err.message }));
            } finally {
                if (mine === seq) grid.removeAttribute('aria-busy');
            }
        }

        $('#community-prev').addEventListener('click', () => { page -= 1; loadGrid(); });
        $('#community-next').addEventListener('click', () => { page += 1; loadGrid(); });
        statusSelect.addEventListener('change', () => { page = 1; loadGrid(); });

        const isNumber = (v) => A.validate.reportNumber(v.trim().toUpperCase());
        input.addEventListener('input', () => {
            if (isNumber(input.value)) return;          // a report number is looked up on Enter
            clearTimeout(timer);
            timer = setTimeout(() => { query = input.value.trim(); page = 1; loadGrid(); }, 300);
        });

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            clearTimeout(timer);
            if (isNumber(input.value)) {
                input.value = input.value.trim().toUpperCase();
                lookup(input.value);
            } else {
                query = input.value.trim();
                page = 1;
                loadGrid();
            }
        });

        loadGrid();
        const initial = (params.get('number') || '').trim().toUpperCase();
        if (initial) {
            input.value = initial;
            lookup(initial);
        }
    }

    // ============================================================== ACCOUNT
    function pageAccount() {
        const alertBox = $('#account-alert');
        const tabs = $$('.tab');
        let user = null;

        // --- tabs (also reachable via #pets, #reports, #settings)
        function openTab(name, focus) {
            const tab = tabs.find((t) => t.dataset.tab === name) || tabs[0];
            tabs.forEach((t) => {
                const active = t === tab;
                t.classList.toggle('active', active);
                t.setAttribute('aria-selected', String(active));
                t.tabIndex = active ? 0 : -1;
                document.getElementById(`${t.dataset.tab}-content`).classList.toggle('active', active);
            });
            if (focus) tab.focus();
            if (tab.dataset.tab === 'inbox') loadInbox();
            if (tab.dataset.tab === 'pets') loadPets();
            if (tab.dataset.tab === 'reports') loadReports();
        }
        tabs.forEach((tab, i) => {
            tab.addEventListener('click', () => {
                openTab(tab.dataset.tab);
                window.history.replaceState(null, '', `#${tab.dataset.tab}`);
            });
            tab.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
                openTab(next.dataset.tab, true);
            });
        });

        if (params.get('verified') === '1') A.showAlert(alertBox, 'success', 'Thank you! Your email address is verified.');
        if (params.get('denied') === '1') A.showAlert(alertBox, 'warning', 'The dashboard is only for volunteers and admins. Ask an admin to give your account access.');

        // --- profile
        const profileForm = $('#profile-form');
        function fillProfile(u) {
            user = u;
            profileForm.full_name.value = u.full_name;
            profileForm.email.value = u.email;
            profileForm.phone.value = u.phone;
            profileForm.address.value = u.address;
            $('#newsletter').checked = u.newsletter;
            $('#public-profile').checked = u.public_profile;
            $('#show-reports').checked = u.show_reports;
            $('#view-my-profile').href = `people.html?id=${u.id}`;
            const badge = $('#verify-badge');
            badge.textContent = u.email_verified ? 'Verified' : 'Not verified';
            badge.className = `verify-badge ${u.email_verified ? 'ok' : 'no'}`;
            $('#verify-status').textContent = u.email_verified
                ? `${u.email} is verified.`
                : `${u.email} is not verified yet. Verify it to send emails from Alagalerto.`;
            $('#resend-verification').classList.toggle('hidden', u.email_verified);

            // profile header (design: avatar, name, role badge, location)
            A.setUserAvatar(u);
            $('#avatar-remove').classList.toggle('hidden', !u.avatar_url);
            $('#profile-name').textContent = u.full_name;
            $('#profile-role').textContent = { admin: 'Administrator', volunteer: 'Verified Volunteer' }[u.role] || 'Community Member';
            const place = (u.address || '').split('\n')[0].trim();
            $('#profile-place').classList.toggle('hidden', !place);
            $('#profile-place-text').textContent = place;
            $('#profile-bio').textContent = u.role === 'volunteer' || u.role === 'admin'
                ? 'Helping rescue, treat and care for animals in the community.'
                : 'An animal lover helping report animals that need care.';
        }

        // --- profile picture
        const avatarInput = $('#avatar-input');
        const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        const pickAvatar = () => avatarInput.click();
        $('#avatar-button').addEventListener('click', pickAvatar);
        $('#avatar-change').addEventListener('click', pickAvatar);

        avatarInput.addEventListener('change', async () => {
            const file = avatarInput.files[0];
            avatarInput.value = '';            // lets the same file be picked again later
            if (!file) return;
            if (!AVATAR_TYPES.includes(file.type)) { A.toast('Please choose a JPG, PNG, GIF or WEBP image.', 'error'); return; }
            if (file.size > 2 * 1024 * 1024) { A.toast('Profile pictures can be up to 2 MB.', 'error'); return; }
            const btn = $('#avatar-change');
            A.setLoading(btn, true, 'Uploading…');
            $('#avatar-button').classList.add('is-busy');
            try {
                const body = new FormData();
                body.append('avatar', file);
                const res = await api.post('/api/auth/avatar', body);
                fillProfile(res.user);
                A.toast(res.message);
            } catch (err) {
                A.toast(err.message, 'error');
            } finally {
                A.setLoading(btn, false);
                $('#avatar-button').classList.remove('is-busy');
            }
        });

        $('#avatar-remove').addEventListener('click', async (e) => {
            if (!window.confirm('Remove your profile picture?')) return;
            const btn = e.currentTarget;
            A.setLoading(btn, true, 'Removing…');
            try {
                const res = await api.del('/api/auth/avatar');
                fillProfile(res.user);
                A.toast(res.message);
            } catch (err) {
                A.toast(err.message, 'error');
            } finally {
                A.setLoading(btn, false);
            }
        });

        function fillStats(reports) {
            const count = (fn) => reports.filter(fn).length;
            $('#stat-total').textContent = reports.length;
            $('#stat-progress').textContent = count((r) => ['Submitted', 'Verified', 'In Progress'].includes(r.status));
            $('#stat-resolved').textContent = count((r) => ['Resolved', 'Closed'].includes(r.status));
        }

        A.sessionReady.then((data) => {
            if (!data.authenticated) { window.location.href = '/login.html?next=/account.html'; return; }
            fillProfile(data.user);
            openTab((window.location.hash || '#profile').slice(1));
            api.get('/api/reports/mine').then((res) => fillStats(res.reports)).catch(() => {});
        });

        profileForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(profileForm);
            if (profileForm.full_name.value.trim().length < 2) {
                A.fieldError(profileForm.full_name, 'Please enter your full name.');
                return;
            }
            const btn = $('#save-profile');
            A.setLoading(btn, true, 'Saving…');
            try {
                const res = await api.put('/api/auth/profile', {
                    full_name: profileForm.full_name.value,
                    phone: profileForm.phone.value,
                    address: profileForm.address.value,
                    newsletter: $('#newsletter').checked,
                });
                fillProfile(res.user);
                const first = res.user.full_name.split(/\s+/)[0];
                $$('[data-user-first-name]').forEach((n) => { n.textContent = first; });
                A.toast('Profile saved.');
            } catch (err) {
                A.applyServerError(profileForm, err, alertBox);
            } finally {
                A.setLoading(btn, false);
            }
        });

        $('#newsletter').addEventListener('change', async (e) => {
            if (!user) return;
            try {
                const res = await api.put('/api/auth/profile', {
                    full_name: user.full_name, phone: user.phone, address: user.address, newsletter: e.target.checked,
                });
                user = res.user;
                A.toast(e.target.checked ? 'Subscribed to the newsletter.' : 'Unsubscribed from the newsletter.');
            } catch (err) {
                e.target.checked = !e.target.checked;
                A.toast(err.message, 'error');
            }
        });

        function privacyToggle(box, key, onMsg, offMsg) {
            box.addEventListener('change', async (e) => {
                if (!user) return;
                try {
                    const res = await api.put('/api/auth/profile', {
                        full_name: user.full_name, phone: user.phone, address: user.address,
                        newsletter: user.newsletter, [key]: e.target.checked,
                    });
                    user = res.user;
                    A.toast(e.target.checked ? onMsg : offMsg);
                } catch (err) {
                    e.target.checked = !e.target.checked;
                    A.toast(err.message, 'error');
                }
            });
        }
        privacyToggle($('#public-profile'), 'public_profile',
            'Your profile now appears in Find People.', 'Your profile is now hidden from Find People.');
        privacyToggle($('#show-reports'), 'show_reports',
            'Your rescue reports now show on your profile.', 'Your rescue reports are now hidden from your profile.');

        // --- inbox
        const inboxList = $('#inbox-list');
        async function loadInbox() {
            inboxList.replaceChildren(el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), 'Loading messages…'));
            try {
                const res = await api.get('/api/notifications');
                if (!res.notifications.length) {
                    inboxList.replaceChildren(el('p', { class: 'empty-state', text: 'No messages yet. When you submit a report, your confirmation will appear here.' }));
                } else {
                    inboxList.replaceChildren(...res.notifications.map((n) => {
                        const item = el('article', { class: `inbox-item${n.unread ? ' unread' : ''}` },
                            el('div', { class: 'inbox-item-head' },
                                el('h4', { text: n.title }),
                                el('span', { class: 'inbox-date', text: A.formatDate(n.created_at, true) })),
                            el('p', { class: 'inbox-body', text: n.body }),
                            el('div', { class: 'card-actions' },
                                n.link ? el('a', { class: 'btn btn-primary btn-sm', href: n.link, text: 'View report' }) : null,
                                el('button', {
                                    type: 'button', class: 'btn btn-secondary btn-sm', text: 'Delete',
                                    onclick: async () => {
                                        try { await api.del(`/api/notifications/${n.id}`); item.remove(); }
                                        catch (err) { A.toast(err.message, 'error'); }
                                    },
                                })));
                        return item;
                    }));
                }
                if (res.unread) {
                    await api.post('/api/notifications/read-all');
                    A.setUnread(0);
                }
            } catch (err) {
                inboxList.replaceChildren(el('p', { class: 'empty-state', text: err.message }));
            }
        }
        $('#inbox-refresh').addEventListener('click', loadInbox);

        // --- pets
        const petsList = $('#pets-list');
        const petForm = $('#add-pet-form');
        const addPetBtn = $('#add-pet-btn');

        async function loadPets() {
            petsList.replaceChildren(el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), 'Loading pets…'));
            try {
                const res = await api.get('/api/pets');
                if (!res.pets.length) {
                    petsList.replaceChildren(el('p', { class: 'empty-state', text: "You haven't added any pets yet." }));
                    return;
                }
                petsList.replaceChildren(...res.pets.map((p) => el('div', { class: 'pet-card' },
                    el('div', { class: 'pet-avatar', 'aria-hidden': 'true', text: typeEmoji(p.animal_type) }),
                    el('h4', { text: p.name }),
                    el('p', { text: `${p.animal_type} • ${p.animal_age}` }),
                    p.notes ? el('p', { text: p.notes }) : null,
                    el('div', { class: 'card-actions' },
                        el('button', {
                            type: 'button', class: 'btn btn-danger btn-sm', text: 'Remove',
                            onclick: async (e) => {
                                if (!window.confirm(`Remove ${p.name} from your pets?`)) return;
                                A.setLoading(e.currentTarget, true, 'Removing…');
                                try {
                                    await api.del(`/api/pets/${p.id}`);
                                    A.toast(`${p.name} removed.`);
                                    loadPets();
                                } catch (err) {
                                    A.toast(err.message, 'error');
                                    loadPets();
                                }
                            },
                        })))));
            } catch (err) {
                petsList.replaceChildren(el('p', { class: 'empty-state', text: err.message }));
            }
        }

        function togglePetForm(show) {
            petForm.classList.toggle('hidden', !show);
            addPetBtn.classList.toggle('hidden', show);
            addPetBtn.setAttribute('aria-expanded', String(show));
            if (show) petForm.name.focus();
            else { petForm.reset(); A.clearErrors(petForm); }
        }
        addPetBtn.addEventListener('click', () => togglePetForm(true));
        $('#cancel-pet').addEventListener('click', () => togglePetForm(false));

        petForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(petForm);
            let ok = true;
            if (!petForm.name.value.trim()) { A.fieldError(petForm.name, 'Please enter a name.'); ok = false; }
            if (!petForm.animal_type.value) { A.fieldError(petForm.animal_type, 'Please select a type.'); ok = false; }
            if (!petForm.animal_age.value) { A.fieldError(petForm.animal_age, 'Please select an age.'); ok = false; }
            if (!ok) return;
            const btn = petForm.querySelector('button[type="submit"]');
            A.setLoading(btn, true, 'Saving…');
            try {
                const res = await api.post('/api/pets', {
                    name: petForm.name.value, animal_type: petForm.animal_type.value,
                    animal_age: petForm.animal_age.value, notes: petForm.notes.value,
                });
                A.toast(res.message);
                togglePetForm(false);
                loadPets();
            } catch (err) {
                A.applyServerError(petForm, err, alertBox);
            } finally {
                A.setLoading(btn, false);
            }
        });

        // --- reports
        const reportsList = $('#reports-list');
        async function loadReports() {
            reportsList.replaceChildren(el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), 'Loading reports…'));
            try {
                const res = await api.get('/api/reports/mine');
                fillStats(res.reports);
                if (!res.reports.length) {
                    reportsList.replaceChildren(el('p', { class: 'empty-state', text: "You haven't filed any reports yet." }));
                    return;
                }
                reportsList.replaceChildren(...res.reports.map((r) => el('div', { class: 'report-card' },
                    el('h5', { text: r.report_number }),
                    el('p', {}, el('strong', { text: 'Animal: ' }), `${r.animal_name} (${r.animal_type})`),
                    el('p', {}, el('strong', { text: 'Status: ' }), el('span', { class: `status-badge ${statusClass(r.status)}`, text: r.status })),
                    el('p', {}, el('strong', { text: 'Date Reported: ' }), A.formatDate(r.created_at)),
                    el('a', { class: 'btn btn-secondary btn-sm', href: `track.html?number=${encodeURIComponent(r.report_number)}`, text: 'View Details' }))));
            } catch (err) {
                reportsList.replaceChildren(el('p', { class: 'empty-state', text: err.message }));
            }
        }

        // --- settings
        $('#resend-verification').addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            A.setLoading(btn, true, 'Sending…');
            try {
                const res = await api.post('/api/auth/resend-verification');
                A.toast(res.message);
            } catch (err) {
                A.toast(err.message, 'error');
            } finally {
                A.setLoading(btn, false);
            }
        });

        const pwForm = $('#password-form');
        pwForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(pwForm);
            const current = pwForm.current_password.value;
            const next = pwForm.new_password.value;
            const confirm = pwForm.confirm_password.value;
            if (!current) { A.fieldError(pwForm.current_password, 'Enter your current password.'); return; }
            const pwError = A.validate.password(next);
            if (pwError) { A.fieldError(pwForm.new_password, pwError); return; }
            if (next !== confirm) { A.fieldError(pwForm.confirm_password, 'New passwords do not match.'); return; }
            const btn = $('#change-password');
            A.setLoading(btn, true, 'Saving…');
            try {
                const res = await api.post('/api/auth/change-password', {
                    current_password: current, new_password: next, confirm_password: confirm,
                });
                pwForm.reset();
                A.toast(res.message);
            } catch (err) {
                A.applyServerError(pwForm, err, alertBox);
            } finally {
                A.setLoading(btn, false);
            }
        });

        $('#logout-all').addEventListener('click', () => {
            if (window.confirm('Log out of every device, including this one?')) A.logout(true);
        });

        const delForm = $('#delete-form');
        delForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(delForm);
            if (!delForm.password.value) { A.fieldError(delForm.password, 'Enter your password to confirm.'); return; }
            if (!window.confirm('Permanently delete your account? This cannot be undone.')) return;
            const btn = delForm.querySelector('button[type="submit"]');
            A.setLoading(btn, true, 'Deleting…');
            try {
                await api.post('/api/auth/delete-account', { password: delForm.password.value });
                window.location.href = '/login.html?deleted=1';
            } catch (err) {
                A.setLoading(btn, false);
                A.applyServerError(delForm, err, alertBox);
            }
        });
    }

    // ============================================================== COMPOSE
    function pageCompose() {
        const form = $('#compose-form');
        const alertBox = $('#compose-alert');
        const notice = $('#compose-notice');
        const counter = $('#char-count');
        const sendBtn = $('#send-email');
        const MAX = 10000;

        // Prefill from links such as the "Apply Now" button.
        if (params.get('to')) form.to.value = params.get('to').slice(0, 300);
        if (params.get('subject')) form.subject.value = params.get('subject').slice(0, 150);

        function updateCounter() {
            const n = form.message.value.length;
            counter.textContent = `${n} / ${MAX}`;
            counter.classList.toggle('over', n > MAX);
        }
        form.message.addEventListener('input', updateCounter);
        updateCounter();

        function parseRecipients(raw) {
            return [...new Set(raw.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
        }

        A.sessionReady.then((data) => {
            if (!data.authenticated) { window.location.href = '/login.html?next=/compose.html'; return; }
            if (!data.email_configured) {
                A.showAlert(notice, 'warning', 'Email delivery is not configured on the server yet, so messages cannot be sent. The site administrator needs to set the SMTP settings in server/.env.');
                sendBtn.disabled = true;
            } else if (!data.user.email_verified) {
                const resend = el('button', {
                    type: 'button', class: 'btn-link', text: 'Resend verification email',
                    onclick: async () => {
                        try { A.toast((await api.post('/api/auth/resend-verification')).message); }
                        catch (err) { A.toast(err.message, 'error'); }
                    },
                });
                A.showAlert(notice, 'warning', `Please verify ${data.user.email} before sending emails. Check your inbox for the link.`, resend);
                sendBtn.disabled = true;
            }
        });

        const sentList = $('#sent-list');
        async function loadSent() {
            try {
                const res = await api.get('/api/email/sent');
                if (!res.emails.length) {
                    sentList.replaceChildren(el('li', { class: 'text-muted', text: 'No emails sent yet.' }));
                    return;
                }
                sentList.replaceChildren(...res.emails.map((m) => el('li', {},
                    el('div', { class: 'sent-subject', text: m.subject }),
                    el('div', { text: `To: ${m.recipient}` }),
                    el('div', { class: 'sent-meta' },
                        A.formatDate(m.created_at, true), ' · ',
                        el('span', { class: m.status === 'failed' ? 'sent-status-failed' : '', text: m.status === 'failed' ? 'Failed' : 'Sent' })))));
            } catch (err) {
                sentList.replaceChildren(el('li', { class: 'text-muted', text: err.message }));
            }
        }
        loadSent();

        $('#clear-email').addEventListener('click', () => {
            if ((form.subject.value || form.message.value) && !window.confirm('Clear this email?')) return;
            form.reset();
            A.clearErrors(form);
            A.showAlert(alertBox, null);
            updateCounter();
            form.to.focus();
        });

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(form);
            A.showAlert(alertBox, null);
            const recipients = parseRecipients(form.to.value);
            const subject = form.subject.value.trim();
            const message = form.message.value.trim();
            let ok = true;
            if (!recipients.length) { A.fieldError(form.to, 'Please enter a recipient email address.'); ok = false; }
            else if (recipients.length > 5) { A.fieldError(form.to, 'You can send to at most 5 recipients at a time.'); ok = false; }
            else {
                const bad = recipients.find((r) => !A.validate.email(r));
                if (bad) { A.fieldError(form.to, `"${bad}" is not a valid email address.`); ok = false; }
            }
            if (!subject) { A.fieldError(form.subject, 'Please enter a subject.'); ok = false; }
            if (!message) { A.fieldError(form.message, 'Please write a message.'); ok = false; }
            else if (message.length > MAX) { A.fieldError(form.message, `Message is too long (max ${MAX} characters).`); ok = false; }
            if (!ok) {
                const first = form.querySelector('.is-invalid');
                if (first) first.focus();
                return;
            }

            A.setLoading(sendBtn, true, 'Sending…');
            try {
                const res = await api.post('/api/email/send', { to: recipients.join(', '), subject, message });
                const failed = res.results.filter((r) => r.status === 'failed');
                A.showAlert(alertBox, failed.length ? 'warning' : 'success', res.message);
                A.toast(failed.length ? 'Sent with some failures.' : 'Email sent successfully!');
                if (!failed.length) { form.reset(); updateCounter(); }
            } catch (err) {
                A.applyServerError(form, err, alertBox);
            } finally {
                A.setLoading(sendBtn, false);
                loadSent();
            }
        });
    }

    // ============================================================ DASHBOARD
    function pageAdmin() {
        const alertBox = $('#admin-alert');
        const rowsBody = $('#report-rows');
        const statGrid = $('#stat-grid');
        const filters = $('#report-filters');
        const statusFilter = $('#filter-status');
        const dialog = $('#report-dialog');
        const updateForm = $('#update-form');
        const updateStatus = $('#update-status');
        let statuses = [];
        let reportPage = 1;
        let userPage = 1;
        let current = null; // report open in the dialog
        let isAdmin = false;

        function loadingRow(body, cols, text) {
            body.replaceChildren(el('tr', {}, el('td', { colspan: cols, class: 'empty-cell' },
                el('div', { class: 'loading-block' }, el('span', { class: 'spinner' }), text))));
        }

        function fillStatusOptions() {
            if (statusFilter.options.length > 1) return;
            statuses.forEach((s) => {
                statusFilter.append(el('option', { value: s, text: s }));
                updateStatus.append(el('option', { value: s, text: s }));
            });
        }

        function renderStats(counts) {
            const total = Object.values(counts).reduce((a, b) => a + b, 0);
            const card = (label, value, status) => el('button', {
                type: 'button',
                class: `stat-card${statusFilter.value === status ? ' active' : ''}`,
                'aria-pressed': String(statusFilter.value === status),
                onclick: () => { statusFilter.value = status; reportPage = 1; loadReports(); },
            }, el('span', { class: 'stat-value', text: value }), el('span', { class: 'stat-label', text: label }));
            statGrid.replaceChildren(card('All reports', total, ''), ...statuses.map((s) => card(s, counts[s] || 0, s)));
        }

        function renderPager(pager, infoEl, page, pages, total, noun) {
            infoEl.textContent = `Page ${page} of ${pages} · ${total} ${noun}`;
            const [prev, next] = $$('button', pager);
            prev.disabled = page <= 1;
            next.disabled = page >= pages;
        }

        async function loadReports() {
            loadingRow(rowsBody, 7, 'Loading reports…');
            const qs = new URLSearchParams({ page: reportPage });
            if ($('#filter-q').value.trim()) qs.set('q', $('#filter-q').value.trim());
            if (statusFilter.value) qs.set('status', statusFilter.value);
            try {
                const res = await api.get(`/api/admin/reports?${qs}`);
                statuses = res.statuses;
                fillStatusOptions();
                renderStats(res.counts);
                renderPager($('#report-pager'), $('#report-page-info'), res.page, res.pages, res.total, 'reports');
                if (!res.reports.length) {
                    rowsBody.replaceChildren(el('tr', {}, el('td', { colspan: 7, class: 'empty-cell', text: 'No reports match.' })));
                    return;
                }
                rowsBody.replaceChildren(...res.reports.map((r) => el('tr', {},
                    el('td', { 'data-label': 'Report' }, el('button', {
                        type: 'button', class: 'link-button', text: r.report_number,
                        onclick: () => openReport(r.report_number),
                    })),
                    el('td', { 'data-label': 'Animal', text: `${r.animal_name} (${r.animal_type})${r.photo_count ? ` · 📷 ${r.photo_count}` : ''}` }),
                    el('td', { 'data-label': 'Condition', text: r.condition }),
                    el('td', { 'data-label': 'Location', class: 'cell-wrap', text: r.location }),
                    el('td', { 'data-label': 'Reporter', text: r.reporter_name }),
                    el('td', { 'data-label': 'Status' }, el('span', { class: `status-badge ${statusClass(r.status)}`, text: r.status })),
                    el('td', { 'data-label': 'Reported', text: A.formatDate(r.created_at, true) }))));
            } catch (err) {
                rowsBody.replaceChildren(el('tr', {}, el('td', { colspan: 7, class: 'empty-cell', text: err.message })));
            }
        }

        // --- report dialog
        function setD(name, value) {
            const node = dialog.querySelector(`[data-d="${name}"]`);
            if (node) node.textContent = value;
        }

        function renderReport(r) {
            current = r;
            setD('report_number', r.report_number);
            setD('status', r.status);
            dialog.querySelector('[data-d="status"]').className = `status-badge ${statusClass(r.status)}`;
            setD('animal', `${r.animal_name} (${r.animal_type})`);
            setD('animal_age', r.animal_age);
            setD('condition', r.condition);
            setD('location', r.location);
            setD('created_at', A.formatDate(r.created_at, true));
            setD('description', r.description);
            $('#dlg-photos').replaceChildren(...r.photos.map((src, i) =>
                el('a', { href: src, target: '_blank', rel: 'noopener' }, el('img', { src, alt: `Photo ${i + 1}`, loading: 'lazy' }))));

            const rep = $('#dlg-reporter');
            if (r.reporter) {
                rep.replaceChildren(
                    el('h4', { text: 'Reporter' }),
                    el('p', { text: r.reporter.name }),
                    el('p', {}, el('a', { href: `mailto:${r.reporter.email}?subject=${encodeURIComponent(`Your report ${r.report_number}`)}`, text: r.reporter.email })),
                    r.reporter.phone ? el('p', {}, el('a', { href: `tel:${r.reporter.phone.replace(/[^\d+]/g, '')}`, text: r.reporter.phone })) : el('p', { class: 'text-muted', text: 'No phone number' }));
            } else {
                rep.replaceChildren(el('h4', { text: 'Reporter' }), el('p', { class: 'text-muted', text: 'Account deleted' }));
            }
            $('#update-notify').disabled = !r.reporter;
            $('#update-notify').checked = !!r.reporter;

            $('#dlg-timeline').replaceChildren(...r.timeline.map((t) => el('div', { class: 'timeline-item' },
                el('div', { class: 'timeline-date', text: A.formatDate(t.date, true) + (t.actor ? ` · ${t.actor}` : '') }),
                el('div', { class: 'timeline-event', text: t.event }))));

            updateStatus.value = r.status;
            updateForm.note.value = '';
            A.clearErrors(updateForm);
            $('#dlg-track-link').href = `track.html?number=${encodeURIComponent(r.report_number)}`;
        }

        async function openReport(number) {
            try {
                const res = await api.get(`/api/admin/reports/${encodeURIComponent(number)}`);
                statuses = res.statuses;
                fillStatusOptions();
                renderReport(res.report);
                if (!dialog.open) dialog.showModal();
                window.history.replaceState(null, '', `admin.html?report=${encodeURIComponent(number)}`);
            } catch (err) {
                A.toast(err.message, 'error');
            }
        }

        function closeDialog() {
            dialog.close();
        }
        $('#dialog-close').addEventListener('click', closeDialog);
        dialog.addEventListener('click', (e) => { if (e.target === dialog) closeDialog(); });
        dialog.addEventListener('close', () => {
            current = null;
            window.history.replaceState(null, '', 'admin.html');
        });

        updateForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (!current) return;
            A.clearErrors(updateForm);
            const note = updateForm.note.value.trim();
            if (updateStatus.value === current.status && !note) {
                A.fieldError(updateForm.note, 'Change the status or write a note to post an update.');
                updateForm.note.focus();
                return;
            }
            const btn = $('#update-submit');
            A.setLoading(btn, true, 'Saving…');
            try {
                const res = await api.post(`/api/admin/reports/${encodeURIComponent(current.report_number)}/update`, {
                    status: updateStatus.value, note, notify: $('#update-notify').checked,
                });
                renderReport(res.report);
                A.toast(res.message);
                loadReports();
            } catch (err) {
                A.applyServerError(updateForm, err, alertBox);
            } finally {
                A.setLoading(btn, false);
            }
        });

        $('#delete-report').addEventListener('click', async (e) => {
            if (!current) return;
            if (!window.confirm(`Permanently delete report ${current.report_number} and its photos? This cannot be undone.`)) return;
            const btn = e.currentTarget;
            A.setLoading(btn, true, 'Deleting…');
            try {
                const res = await api.del(`/api/admin/reports/${encodeURIComponent(current.report_number)}`);
                closeDialog();
                A.toast(res.message);
                loadReports();
            } catch (err) {
                A.toast(err.message, 'error');
            } finally {
                A.setLoading(btn, false);
            }
        });

        // --- filters, paging, refresh
        filters.addEventListener('submit', (e) => { e.preventDefault(); reportPage = 1; loadReports(); });
        statusFilter.addEventListener('change', () => { reportPage = 1; loadReports(); });
        $$('#report-pager button').forEach((b) => b.addEventListener('click', () => {
            reportPage += Number(b.dataset.dir);
            loadReports();
        }));
        $('#refresh-reports').addEventListener('click', () => {
            loadReports();
            if (isAdmin && $('#users-panel').classList.contains('active')) loadUsers();
            if ($('#news-panel').classList.contains('active')) loadNews();
        });

        // --- users (admins)
        const userRows = $('#user-rows');
        async function loadUsers() {
            loadingRow(userRows, 6, 'Loading users…');
            const qs = new URLSearchParams({ page: userPage });
            if ($('#user-q').value.trim()) qs.set('q', $('#user-q').value.trim());
            try {
                const res = await api.get(`/api/admin/users?${qs}`);
                renderPager($('#user-pager'), $('#user-page-info'), res.page, res.pages, res.total, 'users');
                if (!res.users.length) {
                    userRows.replaceChildren(el('tr', {}, el('td', { colspan: 6, class: 'empty-cell', text: 'No users match.' })));
                    return;
                }
                userRows.replaceChildren(...res.users.map((u) => {
                    const select = el('select', { class: 'role-select', 'aria-label': `Role for ${u.full_name}`, disabled: u.id === res.me },
                        ...res.roles.map((r) => el('option', { value: r, text: r.charAt(0).toUpperCase() + r.slice(1), selected: r === u.role })));
                    select.addEventListener('change', async () => {
                        const previous = u.role;
                        if (select.value === 'admin' && !window.confirm(`Make ${u.full_name} an admin? Admins can delete reports and change roles.`)) {
                            select.value = previous;
                            return;
                        }
                        try {
                            const r = await api.post(`/api/admin/users/${u.id}/role`, { role: select.value });
                            u.role = select.value;
                            A.toast(`${u.full_name}: ${r.message}`);
                        } catch (err) {
                            select.value = previous;
                            A.toast(err.message, 'error');
                        }
                    });
                    return el('tr', {},
                        el('td', { 'data-label': 'Name', text: u.full_name + (u.id === res.me ? ' (you)' : '') }),
                        el('td', { 'data-label': 'Email', class: 'cell-wrap', text: u.email }),
                        el('td', { 'data-label': 'Verified', text: u.email_verified ? 'Yes' : 'No' }),
                        el('td', { 'data-label': 'Reports', text: u.report_count }),
                        el('td', { 'data-label': 'Joined', text: A.formatDate(u.created_at) }),
                        el('td', { 'data-label': 'Role' }, select));
                }));
            } catch (err) {
                userRows.replaceChildren(el('tr', {}, el('td', { colspan: 6, class: 'empty-cell', text: err.message })));
            }
        }
        $('#user-filters').addEventListener('submit', (e) => { e.preventDefault(); userPage = 1; loadUsers(); });
        $$('#user-pager button').forEach((b) => b.addEventListener('click', () => {
            userPage += Number(b.dataset.dir);
            loadUsers();
        }));

        // --- news
        const newsRows = $('#news-rows');
        const newsDialog = $('#news-dialog');
        const newsForm = $('#news-form');
        const newsAlert = $('#news-alert');
        const coverPreview = $('#news-cover-preview');
        let newsPosts = [];
        let editing = null;   // post being edited, or null for a new one

        async function loadNews() {
            loadingRow(newsRows, 5, 'Loading posts…');
            try {
                const res = await api.get('/api/admin/news');
                newsPosts = res.posts;
                const select = $('#news-category');
                if (select.options.length === 1) {
                    res.categories.forEach((c) => select.append(el('option', { value: c, text: c })));
                }
                if (!res.posts.length) {
                    newsRows.replaceChildren(el('tr', {}, el('td', { colspan: 5, class: 'empty-cell', text: 'No posts yet. Click "+ New post" to write the first one.' })));
                    return;
                }
                newsRows.replaceChildren(...res.posts.map((p) => el('tr', {},
                    el('td', { 'data-label': 'Title', class: 'cell-wrap' },
                        p.status === 'published' ? el('a', { href: `news.html?id=${p.id}`, target: '_blank', rel: 'noopener', text: p.title }) : p.title),
                    el('td', { 'data-label': 'Category', text: p.category }),
                    el('td', { 'data-label': 'Status' }, el('span', {
                        class: `status-badge ${p.status === 'published' ? 'status-resolved' : 'status-submitted'}`,
                        text: p.status === 'published' ? 'Published' : 'Draft' })),
                    el('td', { 'data-label': 'Date', text: A.formatDate(p.published_at || p.updated_at) }),
                    el('td', { 'data-label': 'Actions' },
                        el('div', { class: 'card-actions' },
                            el('button', { type: 'button', class: 'btn btn-secondary btn-sm', text: 'Edit', onclick: () => openNews(p) }),
                            el('button', { type: 'button', class: 'btn btn-danger btn-sm', text: 'Delete', onclick: () => deleteNews(p) }))))));
            } catch (err) {
                newsRows.replaceChildren(el('tr', {}, el('td', { colspan: 5, class: 'empty-cell', text: err.message })));
            }
        }

        function openNews(post) {
            editing = post || null;
            newsForm.reset();
            A.clearErrors(newsForm);
            A.showAlert(newsAlert, null);
            $('#news-dlg-title').textContent = post ? 'Edit post' : 'New post';
            if (post) {
                newsForm.title.value = post.title;
                newsForm.category.value = post.category;
                newsForm.status.value = post.status;
                newsForm.body.value = post.body;
            }
            coverPreview.classList.toggle('hidden', !(post && post.cover_url));
            if (post && post.cover_url) coverPreview.querySelector('img').src = post.cover_url;
            newsDialog.showModal();
            newsForm.title.focus();
        }

        async function deleteNews(post) {
            if (!window.confirm(`Delete "${post.title}"? This cannot be undone.`)) return;
            try {
                const res = await api.del(`/api/admin/news/${post.id}`);
                A.toast(res.message);
                loadNews();
            } catch (err) {
                A.toast(err.message, 'error');
            }
        }

        newsForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            A.clearErrors(newsForm);
            A.showAlert(newsAlert, null);
            let ok = true;
            if (newsForm.title.value.trim().length < 4) { A.fieldError(newsForm.title, 'Please enter a title (at least 4 characters).'); ok = false; }
            if (!newsForm.category.value) { A.fieldError(newsForm.category, 'Please choose a category.'); ok = false; }
            if (newsForm.body.value.trim().length < 20) { A.fieldError(newsForm.body, 'Please write the story (at least 20 characters).'); ok = false; }
            const file = newsForm.cover.files[0];
            if (file && file.size > 5 * 1024 * 1024) { A.fieldError(newsForm.cover, 'The cover photo can be up to 5 MB.'); ok = false; }
            if (!ok) { newsForm.querySelector('.is-invalid').focus(); return; }

            const btn = $('#news-save');
            A.setLoading(btn, true, 'Saving…');
            try {
                const url = editing ? `/api/admin/news/${editing.id}` : '/api/admin/news';
                const res = await api.post(url, new FormData(newsForm));
                newsDialog.close();
                A.toast(res.message);
                loadNews();
            } catch (err) {
                A.applyServerError(newsForm, err, newsAlert);
            } finally {
                A.setLoading(btn, false);
            }
        });
        $('#new-post').addEventListener('click', () => openNews(null));
        $('#news-dialog-close').addEventListener('click', () => newsDialog.close());
        $('#news-cancel').addEventListener('click', () => newsDialog.close());
        newsDialog.addEventListener('click', (e) => { if (e.target === newsDialog) newsDialog.close(); });

        // --- tabs
        const tabs = $$('.admin-page .tab');
        tabs.forEach((tab) => tab.addEventListener('click', () => {
            tabs.forEach((t) => {
                const active = t === tab;
                t.classList.toggle('active', active);
                t.setAttribute('aria-selected', String(active));
                document.getElementById(`${t.dataset.tab}-panel`).classList.toggle('active', active);
            });
            if (tab.dataset.tab === 'users') loadUsers();
            if (tab.dataset.tab === 'news') loadNews();
        }));

        A.sessionReady.then((data) => {
            if (!data.authenticated) { window.location.href = '/login.html?next=/admin.html'; return; }
            isAdmin = data.user.role === 'admin';
            loadReports();
            const open = (params.get('report') || '').trim().toUpperCase();
            if (A.validate.reportNumber(open)) openReport(open);
        });
    }

    // ============================================================= dispatch
    const pages = {
        home: pageHome,
        news: pageNews,
        people: pagePeople,
        admin: pageAdmin,
        login: pageLogin,
        signup: pageSignup,
        forgot: pageForgot,
        reset: pageReset,
        report: pageReport,
        track: pageTrack,
        account: pageAccount,
        compose: pageCompose,
    };

    document.addEventListener('DOMContentLoaded', () => {
        const init = pages[document.body.dataset.page];
        if (init) init();
    });
})();
