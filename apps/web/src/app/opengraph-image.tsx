import { ImageResponse } from "next/og";

export const alt = "SelectYourClinic — Choice, made clear.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#1D3B2F",
          color: "#F3ECE1",
          padding: "72px 80px",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              fontSize: "28px",
              fontWeight: 700,
              letterSpacing: "-0.02em",
            }}
          >
            <span>select</span>
            <span style={{ color: "#E89A73", fontStyle: "italic" }}>your</span>
            <span>clinic</span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              backgroundColor: "rgba(243, 236, 225, 0.12)",
              borderRadius: "999px",
              padding: "10px 22px",
              fontSize: "20px",
              fontWeight: 600,
              color: "#E89A73",
            }}
          >
            <span>100% Free for Patients</span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "baseline",
              fontSize: "70px",
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
              maxWidth: "960px",
            }}
          >
            <span>Find the right dental clinic for&nbsp;</span>
            <span style={{ color: "#E89A73", fontStyle: "italic" }}>you</span>
            <span style={{ color: "#E89A73" }}>.</span>
          </div>
          <div
            style={{
              display: "flex",
              fontSize: "28px",
              lineHeight: 1.4,
              color: "rgba(243, 236, 225, 0.82)",
              maxWidth: "880px",
            }}
          >
            Audited dental clinics, transparent stay length &amp; remote
            aftercare, and personalized pricing revealed after your
            consultation.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(243, 236, 225, 0.16)",
            paddingTop: "24px",
            fontSize: "22px",
            color: "rgba(243, 236, 225, 0.72)",
          }}
        >
          <span>Choice, made clear.</span>
          <span style={{ color: "#E89A73", fontWeight: 600 }}>
            selectyourclinic.com
          </span>
        </div>
      </div>
    ),
    { ...size },
  );
}
