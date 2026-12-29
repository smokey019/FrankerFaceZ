/* eslint strict: off */
'use strict';
(() => {
	// Non-HTML documents (JSON, XML) have no body to inject into. Also skip
	// about:blank and srcdoc frames, which the manifest never injects into but
	// the service worker's re-injection can reach.
	if ( ! document.body || ! /^https?:$/.test(location.protocol) )
		return;

	const browser = globalThis.browser ?? globalThis.chrome;

	// Add-ons ship inside the extension package (web/addons/). The page asks
	// for one by id and it is loaded here, where runtime.getURL() guarantees
	// the script comes from the package and never from a remote server. This
	// is registered before the checks below so that a re-injected copy of this
	// script takes over from one orphaned by an extension update.
	window.addEventListener('message', evt => {
		const id = evt.source === window && evt.data?.ffz_load_addon;
		if ( typeof id !== 'string' || ! /^[a-z0-9][a-z0-9_-]*$/i.test(id) )
			return;

		const el_id = `ffz-loaded-addon-${id}`;
		if ( document.getElementById(el_id) )
			return;

		let url;
		try {
			url = browser.runtime.getURL(`web/addons/${id}/script.js`);
		} catch(err) {
			// This copy was orphaned by an extension update.
			return;
		}

		const addon_script = document.createElement('script');
		addon_script.id = el_id;
		addon_script.crossOrigin = 'anonymous';
		addon_script.src = url;
		addon_script.addEventListener('error', () => addon_script.remove());
		document.head.appendChild(addon_script);
	});

	// The service worker re-injects this script into tabs the browser missed,
	// so it can run twice. Stay quiet if the extension already handled this page.
	if ( document.body.dataset.ffzSource === 'extension' )
		return;

	const is_firefox = (typeof browser === 'object' && browser.runtime.getURL('').startsWith('moz'));

	if (
		// Don't run on certain sub-domains.
		/^(?:localhost\.rig|blog|im|chatdepot|tmi|api|brand|dev|gql|passport)\./.test(location.hostname)
		||
		// Don't run on pages that have disabled FFZ.
		/disable_frankerfacez/.test(location.search)
		||
		// Don't run on pages we've already run on.
		document.body.dataset.ffzSource
	) {
		// Tell the service worker we aren't injecting.
		browser.runtime.sendMessage({
			type: 'ffz_not_supported'
		});
		return;
	}

	document.body.dataset.ffzSource = 'extension';
	document.body.dataset.ffzExtension = browser.runtime.id;

	// Make sure to wake the service worker up early.
	browser.runtime.sendMessage({
		type: 'ffz_injecting'
	});

	// Set up a bridge for connections, since Firefox
	// doesn't support externally_connectable.
	if (is_firefox) {
		let port;
		const initialize = () => {
			port = browser.runtime.connect({ name: 'ffz-cs-bridge' });
			port.onMessage.addListener(msg => {
				window.postMessage({
					ffz_from_worker: true,
					...msg
				}, window.location.origin);
			});
			port.onDisconnect.addListener(() => {
				// Try to re-establish the connection.
				console.log('FFZ-CS-Bridge: Disconnected, attempting to reconnect.');
				setTimeout(initialize, 0);
			});
		};

		initialize();

		window.addEventListener('message', evt => {
			if (evt.source !== window || ! evt.data?.ffz_to_worker )
				return;

			try {
				port.postMessage(evt.data);
			} catch(ignore) {
				initialize();
				try {
					port.postMessage(evt.data);
				} catch(err) {
					console.log('FFZ-CS-Bridge: Error sending message to extension.', err);
				}
			}
		});
	}

	// Let the extension send messages to the page directly.
	browser.runtime.onMessage.addListener(msg => {
		if (msg?.ffz_from_worker)
			window.postMessage(msg, window.location.origin);

		return false;
	});

	// Now, inject our script into the page context.
	const HOST = location.hostname,
		SERVER = browser.runtime.getURL('web'),
		script = document.createElement('script');

	let FLAVOR =
			HOST.includes('player') ? 'player' :
				HOST.includes('clips') ? 'clips' :
					(location.pathname === '/p/ffz_bridge/' ? 'bridge' : 'avalon');

	if (FLAVOR === 'clips' && location.pathname === '/embed')
		FLAVOR = 'player';

	script.id = 'ffz-script';
	script.async = true;
	script.crossOrigin = 'anonymous';
	script.src = `${SERVER}/${FLAVOR}.js?_=${Date.now()}`;
	script.dataset.path = SERVER;

	document.head.appendChild(script);
})();
