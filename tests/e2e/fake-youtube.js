// Deterministic stand-in for https://www.youtube.com/iframe_api used by e2e tests.
// Real YouTube refuses to play inside automated browsers, so tests exercise our
// sync logic against this simulated player instead.
(function () {
  const DURATION = { dQw4w9WgXcQ: 40, '9bZkp7q19f0': 25 };
  class Player {
    constructor(el, opts) {
      this.opts = opts;
      this.state = -1;
      this.base = 0;
      this.startedAt = 0;
      this.rate = 1;
      this.videoId = null;
      const div = document.createElement('div');
      div.className = 'fake-yt';
      div.style.cssText = 'width:100%;height:100%;background:#123';
      el.replaceWith(div);
      setTimeout(() => opts.events?.onReady?.(), 50);
    }
    _set(s) {
      this.state = s;
      this.opts.events?.onStateChange?.({ data: s });
    }
    _now() {
      return this.state === 1 ? this.base + ((performance.now() - this.startedAt) / 1000) * this.rate : this.base;
    }
    loadVideoById(o) {
      this.videoId = o.videoId;
      this.base = o.startSeconds || 0;
      if (o.videoId === 'aaaaaaaaaaa') {
        setTimeout(() => this.opts.events?.onError?.({ data: 150 }), 100);
        return;
      }
      this._set(3);
      setTimeout(() => this.playVideo(), 250);
    }
    cueVideoById(o) {
      this.videoId = o.videoId;
      this.base = o.startSeconds || 0;
      this._set(5);
    }
    playVideo() {
      this.startedAt = performance.now();
      this._set(1);
    }
    pauseVideo() {
      this.base = this._now();
      this._set(2);
    }
    stopVideo() {
      this.base = 0;
      this._set(-1);
    }
    seekTo(s) {
      this.base = s;
      this.startedAt = performance.now();
    }
    getCurrentTime() {
      return this._now();
    }
    getDuration() {
      return this.state === 1 || this.state === 2 ? (window.__fakeYtDuration ?? DURATION[this.videoId] ?? 60) : 0;
    }
    getPlayerState() {
      return this.state;
    }
    setVolume(v) {
      window.__fakeYtVolume = v;
    }
    unMute() {}
    getAvailablePlaybackRates() {
      return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
    }
    setPlaybackRate(r) {
      this.base = this._now();
      this.startedAt = performance.now();
      this.rate = r;
    }
    getPlaybackRate() {
      return this.rate;
    }
    destroy() {}
  }
  window.YT = { Player };
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);
})();
