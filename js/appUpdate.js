// Registers the service worker and reports a waiting new app version to .NET (AppUpdateService).
// Classic script (not a module) so registration starts before Blazor has loaded.
(() => {
    const checkIntervalMs = 30 * 60 * 1000;

    let registration = null;
    let listener = null;
    let updateReady = false;
    let applying = false;

    function notify() {
        updateReady = true;
        if (listener) {
            listener.invokeMethodAsync('OnUpdateAvailable').catch(error => console.warn('App update: notification failed', error));
        }
    }

    // A worker that finished installing while another one controls the page is a new version waiting to take over.
    function track(worker) {
        if (!worker) {
            return;
        }
        worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                notify();
            }
        });
    }

    function checkForUpdate() {
        return registration ? registration.update().catch(error => console.warn('App update: check failed', error)) : Promise.resolve();
    }

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' })
            .then(reg => {
                registration = reg;
                if (reg.waiting && navigator.serviceWorker.controller) {
                    notify();
                }
                track(reg.installing);
                reg.addEventListener('updatefound', () => track(reg.installing));

                // Installed PWAs (especially on iOS) stay open for a long time; check regularly and when shown again.
                setInterval(checkForUpdate, checkIntervalMs);
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') {
                        checkForUpdate();
                    }
                });
            })
            .catch(error => console.warn('App update: service worker registration failed', error));

        // Only reload for a takeover we asked for, not for the very first installation.
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (applying) {
                applying = false;
                window.location.reload();
            }
        });
    }

    window.appUpdate = {
        /** Registers the .NET listener; returns true if an update is already waiting. */
        subscribe(dotNetRef) {
            listener = dotNetRef;
            return updateReady;
        },

        unsubscribe() {
            listener = null;
        },

        /** Asks the server for a new version. Returns 'available', 'installing', 'none' or 'unsupported'. */
        async check() {
            if (!registration) {
                return 'unsupported';
            }
            await checkForUpdate();
            if (registration.waiting && navigator.serviceWorker.controller) {
                notify();
                return 'available';
            }
            return registration.installing ? 'installing' : 'none';
        },

        /** Activates the waiting version; the page reloads once the new service worker has taken over. */
        apply() {
            const waiting = registration && registration.waiting;
            if (!waiting) {
                window.location.reload();
                return;
            }
            applying = true;
            waiting.postMessage({ type: 'SKIP_WAITING' });
        }
    };
})();
