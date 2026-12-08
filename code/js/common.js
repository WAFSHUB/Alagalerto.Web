/* common.js - shared helpers loaded on every ALAGALERTO page
   (API calls, session/header, mobile nav, toasts, form helpers). */
(function () {
    'use strict';

    // ------------------------------------------------------------ API
    class ApiError extends Error {
        constructor(message, status, field, data) {
            super(message);
            this.status = status;
            this.field = field;
            this.data = data || {};
        }
    }

    async function request(method, url, body) {
        const headers = { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' };
        let payload;
        if (body instanceof FormData) {
            payload = body;
        } else if (body !== undefined) {
            headers['Content-Type'] = 'application/json';
            payload = JSON.stringify(body);
        }
        let res;
        try {
            res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
        } catch (err) {
            throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
        }
        let data = null;
        try { data = await res.json(); } catch (_) { /* not JSON */ }
        if (!res.ok || !data || data.ok === false) {
            const msg = (data && data.error) || `Something went wrong (error ${res.status}).`;
            throw new ApiError(msg, res.status, data && data.field, data);
        }
        return data;
    }

    const api = {
        get: (url) => request('GET', url),
        post: (url, body) => request('POST', url, body === undefined ? {} : body),
        put: (url, body) => request('PUT', url, body),
        del: (url) => request('DELETE', url),
    };

    // ------------------------------------------------------- DOM utils
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    /** Create an element safely (text is never parsed as HTML). */
    function el(tag, attrs, ...children) {
        const node = document.createElement(tag);
        Object.entries(attrs || {}).forEach(([k, v]) => {
            if (v === null || v === undefined || v === false) return;
            if (k === 'class') node.className = v;
            else if (k === 'text') node.textContent = v;
            else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
            else node.setAttribute(k, v === true ? '' : v);
        });
        children.flat().forEach((c) => {
            if (c === null || c === undefined || c === false) return;
            node.append(c instanceof Node ? c : document.createTextNode(String(c)));
        });
        return node;
    }

    // ------------------------------------------------------ feedback
    function toast(message, type = 'success') {
        // Inside an open modal dialog, toasts must live in the dialog to be visible.
        const host = document.querySelector('dialog[open]') || document.body;
        let box = host.querySelector(':scope > .toast-container');
        if (!box) {
            box = el('div', { class: 'toast-container', role: 'status', 'aria-live': 'polite' });
            host.append(box);
        }
        const t = el('div', { class: `toast toast-${type}`, text: message });
        box.append(t);
        setTimeout(() => {
            t.classList.add('toast-leaving');
            setTimeout(() => t.remove(), 300);
        }, 4500);
    }

    /** Render an alert box into a container (replacing its contents). */
    function showAlert(container, type, message, extra) {
        if (typeof container === 'string') container = $(container);
        if (!container) return;
        container.replaceChildren();
        if (!message) return;
        const box = el('div', { class: `alert alert-${type}` }, message);
        if (extra) box.append(' ', extra);
        container.append(box);
        if (type === 'error') container.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    // Remembers each busy button's original contents (text *and* icons).
    const savedButtonContent = new WeakMap();

    function setLoading(button, loading, loadingText) {
        if (!button) return;
        if (loading) {
            if (!savedButtonContent.has(button)) savedButtonContent.set(button, Array.from(button.childNodes));
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
            // icon-only buttons get just a spinner; the text goes to screen readers
            const iconOnly = !button.textContent.trim();
            button.replaceChildren(el('span', { class: 'spinner', 'aria-hidden': 'true' }),
                iconOnly ? el('span', { class: 'sr-only', text: loadingText || 'Please wait…' }) : (loadingText || 'Please wait…'));
        } else {
            button.disabled = false;
            button.removeAttribute('aria-busy');
            const saved = savedButtonContent.get(button);
            if (saved) {
                button.replaceChildren(...saved);
                savedButtonContent.delete(button);
            }
        }
    }

    // ---------------------------------------------------- validation
    const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

    const validate = {
        email: (v) => typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v) && !v.includes('..'),
        password: (v) => {
            if (!v) return 'Password is required.';
            if (v.length < 8) return 'Password must be at least 8 characters.';
            if (v.length > 128) return 'Password must be at most 128 characters.';
            if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return 'Password must contain at least one letter and one number.';
            return '';
        },
        reportNumber: (v) => /^AG-\d{6}-\d{2}$/.test(v),
    };

    function clearErrors(form) {
        $$('.field-error', form).forEach((e) => e.remove());
        $$('.is-invalid', form).forEach((e) => {
            e.classList.remove('is-invalid');
            e.removeAttribute('aria-invalid');
        });
    }

    function fieldError(input, message) {
        if (typeof input === 'string') input = document.getElementById(input);
        if (!input) return;
        input.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        const id = `${input.id}-error`;
        let msg = document.getElementById(id);
        if (!msg) {
            msg = el('div', { class: 'field-error', id });
            const anchor = input.closest('.password-wrap, .input-icon, .type-options') || input;
            anchor.after(msg);
        }
        msg.textContent = message;
        input.setAttribute('aria-describedby', id);
    }

    /** Map a server error with a `field` to the matching input in the form. */
    function applyServerError(form, err, alertBox, fieldMap = {}) {
        if (err.field && form) {
            const name = fieldMap[err.field] || err.field;
            const input = form.querySelector(`[name="${name}"]`);
            if (input) {
                fieldError(input, err.message);
                input.focus();
                return;
            }
        }
        showAlert(alertBox, 'error', err.message);
    }

    function formatDate(sqlDate, withTime) {
        if (!sqlDate) return '';
        const d = new Date(sqlDate.replace(' ', 'T') + 'Z'); // server stores UTC
        if (Number.isNaN(d.getTime())) return sqlDate;
        const opts = { year: 'numeric', month: 'short', day: 'numeric' };
        if (withTime) Object.assign(opts, { hour: 'numeric', minute: '2-digit' });
        return d.toLocaleString(undefined, opts);
    }

    function safeNext(value) {
        // Only allow same-site relative paths like "/report.html".
        return typeof value === 'string' && /^\/(?!\/)[A-Za-z0-9\-_./?=&%]*$/.test(value) && !value.includes('\\') ? value : null;
    }

    // -------------------------------------------------------- session
    let currentUser = null;
    const sessionReady = api.get('/api/auth/me')
        .then((data) => {
            currentUser = data.authenticated ? data.user : null;
            return data;
        })
        .catch(() => ({ authenticated: false, user: null }));

    function renderHeader(data) {
        const area = $('#user-area');
        const user = data && data.authenticated ? data.user : null;
        $$('[data-guest]').forEach((n) => n.classList.toggle('hidden', !!user));
        $$('[data-auth]').forEach((n) => n.classList.toggle('hidden', !user));
        const isStaff = !!user && (user.role === 'volunteer' || user.role === 'admin');
        $$('[data-staff]').forEach((n) => n.classList.toggle('hidden', !isStaff));
        $$('[data-admin-only]').forEach((n) => n.classList.toggle('hidden', !(user && user.role === 'admin')));
        if (user) {
            const first = user.full_name.trim().split(/\s+/)[0];
            $$('[data-user-first-name]').forEach((n) => { n.textContent = first; });
            setUserAvatar(user);
        }
        setUnread(user ? data.unread || 0 : 0);
        if (area) area.classList.add('ready');
    }

    /** Fill every avatar spot with the user's photo, or their initials. */
    function setUserAvatar(user) {
        currentUser = user;
        const initials = user.full_name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
        $$('[data-user-initials]').forEach((n) => {
            n.classList.toggle('has-photo', !!user.avatar_url);
            n.replaceChildren(user.avatar_url ? el('img', { src: user.avatar_url, alt: '' }) : initials);
        });
    }

    function setUnread(count) {
        $$('[data-unread]').forEach((n) => {
            n.textContent = count > 99 ? '99+' : String(count);
            n.classList.toggle('hidden', !count);
        });
    }

    async function logout(everywhere) {
        try {
            await api.post(everywhere ? '/api/auth/logout-all' : '/api/auth/logout');
        } catch (_) { /* session may already be gone */ }
        window.location.href = '/login.html?loggedout=1';
    }

    // ----------------------------------------------------------- init
    function setupNav() {
        const toggle = $('.nav-toggle');
        const nav = $('#main-nav');
        if (toggle && nav) {
            toggle.addEventListener('click', () => {
                const open = toggle.getAttribute('aria-expanded') !== 'true';
                toggle.setAttribute('aria-expanded', String(open));
                toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
                nav.classList.toggle('open', open);
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && nav.classList.contains('open')) {
                    toggle.click();
                    toggle.focus();
                }
            });
        }
        // Highlight the current page.
        let page = window.location.pathname.split('/').pop() || 'index.html';
        if (!page.includes('.')) page += '.html';
        $$('.main-nav ul a').forEach((a) => {
            const isCurrent = a.getAttribute('href') === page;
            a.classList.toggle('active', isCurrent);
            if (isCurrent) a.setAttribute('aria-current', 'page');
        });
        // Dropdown groups (e.g. Track Report -> Track a Report / Send Email).
        const subs = $$('.has-sub');
        const closeSubs = (except) => subs.forEach((li) => {
            if (li === except) return;
            li.classList.remove('open');
            li.querySelector('.sub-toggle').setAttribute('aria-expanded', 'false');
        });
        subs.forEach((li) => {
            const btn = li.querySelector('.sub-toggle');
            if (li.querySelector('a.active')) btn.classList.add('active');
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const open = !li.classList.contains('open');
                closeSubs(li);
                li.classList.toggle('open', open);
                btn.setAttribute('aria-expanded', String(open));
            });
        });
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.has-sub')) closeSubs();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const openLi = subs.find((li) => li.classList.contains('open'));
            if (openLi) { closeSubs(); openLi.querySelector('.sub-toggle').focus(); }
        });
        $$('[data-logout]').forEach((b) => b.addEventListener('click', () => logout(false)));
    }

    function setupFooterTrack() {
        $$('.js-track-form').forEach((form) => {
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                const input = form.querySelector('input');
                const value = input.value.trim().toUpperCase();
                clearErrors(form);
                if (!validate.reportNumber(value)) {
                    fieldError(input, 'Enter a report number like AG-101726-25.');
                    input.focus();
                    return;
                }
                window.location.href = `/track.html?number=${encodeURIComponent(value)}`;
            });
        });
    }

    function setupImageFallbacks() {
        // Hide images that fail to load instead of showing a broken icon.
        const hide = (img) => {
            img.classList.add('img-missing');
            const about = img.closest('.about-content');
            if (about) about.classList.add('no-image');
        };
        $$('img').forEach((img) => {
            // images filled in later by script (no src yet) are not broken
            img.addEventListener('load', () => img.classList.remove('img-missing'));
            if (!img.getAttribute('src')) return;
            if (img.complete && img.naturalWidth === 0) hide(img);
            else img.addEventListener('error', () => hide(img), { once: true });
        });
    }

    function setupPasswordToggles() {
        $$('.toggle-password').forEach((btn) => {
            btn.addEventListener('click', () => {
                const input = document.getElementById(btn.getAttribute('aria-controls'));
                const show = input.type === 'password';
                input.type = show ? 'text' : 'password';
                btn.textContent = show ? 'Hide' : 'Show';
                btn.setAttribute('aria-pressed', String(show));
            });
        });
    }

    function warnIfOpenedAsFile() {
        if (window.location.protocol === 'file:') {
            document.body.prepend(el('div', { class: 'file-banner' },
                'This page was opened as a file. Start the server (python app.py) and open http://localhost:5000 so login and forms work.'));
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        warnIfOpenedAsFile();
        setupNav();
        setupFooterTrack();
        setupImageFallbacks();
        setupPasswordToggles();
        sessionReady.then(renderHeader);
    });

    window.Alagalerto = {
        api, ApiError, $, $$, el, toast, showAlert, setLoading, validate,
        clearErrors, fieldError, applyServerError, formatDate, safeNext, logout, setUnread,
        setUserAvatar, sessionReady,
        get user() { return currentUser; },
    };
})();
