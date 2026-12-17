// Leitor de QR code pela câmera (BarcodeDetector: Chrome/Edge no Android e computador).
// Onde não existir, a página esconde o botão e o cliente digita a chave.
export const leitorDisponivel = () => 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

export async function lerQr(video, { aoLer, aoErro }) {
  let stream, parar = false;
  try {
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream; video.hidden = false; await video.play();
    const passo = async () => {
      if (parar) return;
      try {
        const achados = await detector.detect(video);
        if (achados.length) { fechar(); aoLer(achados[0].rawValue); return; }
      } catch { /* quadro ainda não pronto */ }
      setTimeout(passo, 250);
    };
    passo();
  } catch (e) { fechar(); aoErro?.(e); }
  function fechar() { parar = true; stream?.getTracks().forEach((t) => t.stop()); video.hidden = true; video.srcObject = null; }
  return fechar;
}
