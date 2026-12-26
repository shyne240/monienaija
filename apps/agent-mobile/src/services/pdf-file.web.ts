/** Browser build: downloads the PDF through the browser. */
export async function savePdf(contentBase64: string, name: string): Promise<void> {
  const link = document.createElement('a');
  link.href = `data:application/pdf;base64,${contentBase64}`;
  link.download = `${name}.pdf`;
  link.click();
}

export const sharePdf = savePdf;
