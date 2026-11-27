import { useEffect, useRef, useState } from "react";
import { Html5Qrcode } from "html5-qrcode";

const T = {
  gold: '#0057b3',
  goldDim: '#e3edf7',
  muted: '#6a8ca8',
  text: '#0a2540',
  sub: '#2c5775',
  surface: '#ffffff',
  border: '#d6e2ef',
  crimson: '#b22234',
  green: '#0d7a3e',
  font: "'Inter', -apple-system, sans-serif",
};

export function QRScanner({ onScanSuccess, onError, isActive }) {
  const [scanner, setScanner] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [debugInfo, setDebugInfo] = useState("Waiting to start...");
  const containerRef = useRef(null);
  const isStoppingRef = useRef(false);
  const isProcessingRef = useRef(false);
  const isPausedRef = useRef(false);

  const stopScanner = async () => {
    if (isStoppingRef.current) return;
    isStoppingRef.current = true;
    try {
      if (scanner) {
        try { await scanner.stop(); } catch (e) {}
        try { await scanner.clear(); } catch (e) {}
      }
    } catch (e) {
      console.warn("[QR] Stop error:", e);
    } finally {
      setScanner(null);
      setScanning(false);
      isStoppingRef.current = false;
    }
  };

  // Expose a pause function to prevent scanning without destroying the camera
  const pauseScanner = async () => {
    if (scanner) {
      try { await scanner.stop(); } catch (e) {}
      setScanning(false);
      setDebugInfo("Scanner paused");
    }
    isPausedRef.current = true;
  };

  useEffect(() => {
    if (!isActive) {
      stopScanner();
      setDebugInfo("Scanner paused");
      return;
    }

    const startScan = async () => {
      try {
        if (!containerRef.current) return;
        await stopScanner();
        isStoppingRef.current = false;
        isProcessingRef.current = false;
        isPausedRef.current = false;

        setDebugInfo("Initializing camera...");
        const qr = new Html5Qrcode(containerRef.current.id);

        const config = {
          fps: 15,
          qrbox: { width: 280, height: 280 },
          aspectRatio: 1.0,
        };

        setDebugInfo("Starting camera...");

        await qr.start(
          { facingMode: "environment" },
          config,
          async (decodedText) => {
            // Prevent multiple scans and ignore if paused
            if (isProcessingRef.current || isPausedRef.current) return;
            isProcessingRef.current = true;

            console.log("[QR] DECODED:", decodedText);
            setDebugInfo(`✅ Decoded: "${decodedText}"`);

            // Stop the scanner completely after a successful decode
            await stopScanner();
            setScanning(false);
            onScanSuccess(decodedText);

            // Reset the processing flag after a cooldown, but keep scanner stopped
            setTimeout(() => {
              isProcessingRef.current = false;
            }, 3000);
          },
          () => {} // ignore intermediate errors
        );

        setScanner(qr);
        setScanning(true);
        setDebugInfo("📷 Camera active — scanning for QR codes");
        setErrorMsg(null);
      } catch (err) {
        console.error("[QR] Error:", err);
        setErrorMsg(err.message || "Could not access camera. Please allow camera permissions.");
        setDebugInfo(`❌ Error: ${err.message}`);
        setScanning(false);
        if (onError) onError(err);
      }
    };

    startScan();

    return () => {
      stopScanner();
    };
  }, [isActive]);

  // Allow parent to pause scanner (e.g., after error)
  const pause = async () => {
    await pauseScanner();
  };

  return (
    <div style={{ width: '100%', maxWidth: 500, margin: '0 auto' }}>
      <div
        id="qr-reader"
        ref={containerRef}
        style={{
          width: '100%',
          paddingBottom: '100%',
          position: 'relative',
          background: '#000',
          borderRadius: 16,
          overflow: 'hidden',
        }}
      />

      {errorMsg && (
        <div style={{ marginTop: 12, color: T.crimson, fontSize: 14, textAlign: 'center' }}>
          ⚠️ {errorMsg}
        </div>
      )}

      <div style={{ marginTop: 12, color: T.sub, fontSize: 13, textAlign: 'center' }}>
        {debugInfo}
      </div>

      {!isActive && (
        <div style={{ marginTop: 8, color: T.muted, fontSize: 12, textAlign: 'center' }}>
          Scanner paused — click "Start Camera" below
        </div>
      )}
    </div>
  );
}