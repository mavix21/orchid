import brFlag from "@/cash-out/flags/br.svg";
import coFlag from "@/cash-out/flags/co.svg";
import gcashLogo from "@/cash-out/logos/gcash.svg";
import inFlag from "@/cash-out/flags/in.svg";
import keFlag from "@/cash-out/flags/ke.svg";
import mercadopagoLogo from "@/cash-out/logos/mercadopago.svg";
import mpesaLogo from "@/cash-out/logos/mpesa.svg";
import mxFlag from "@/cash-out/flags/mx.svg";
import nequiLogo from "@/cash-out/logos/nequi.svg";
import peFlag from "@/cash-out/flags/pe.svg";
import phFlag from "@/cash-out/flags/ph.svg";
import pixLogo from "@/cash-out/logos/pix.svg";
import upiLogo from "@/cash-out/logos/upi.svg";
import yapeLogo from "@/cash-out/logos/yape.webp";

export type CashOut = {
  flag: string;
  method: string;
  logo: string;
  amount: string;
  receiverUsername: string;
  longitude: number;
  latitude: number;
};

export type CashOuts = readonly [CashOut, ...ReadonlyArray<CashOut>];

export const cashOuts: CashOuts = [
  {
    flag: peFlag,
    method: "Yape",
    logo: yapeLogo,
    amount: "S/ 70.00",
    receiverUsername: "raul",
    longitude: -77.04,
    latitude: -12.05,
  },
  {
    flag: coFlag,
    method: "Nequi",
    logo: nequiLogo,
    amount: "$ 78.000 COP",
    receiverUsername: "beto",
    longitude: -74.07,
    latitude: 4.71,
  },
  {
    flag: mxFlag,
    method: "Mercado Pago",
    logo: mercadopagoLogo,
    amount: "MX$ 370.00",
    receiverUsername: "leo",
    longitude: -99.13,
    latitude: 19.43,
  },
  {
    flag: brFlag,
    method: "Pix",
    logo: pixLogo,
    amount: "R$ 108,00",
    receiverUsername: "camila",
    longitude: -46.63,
    latitude: -23.55,
  },
  {
    flag: keFlag,
    method: "M-Pesa",
    logo: mpesaLogo,
    amount: "KSh 2,580",
    receiverUsername: "rosa",
    longitude: 36.82,
    latitude: -1.29,
  },
  {
    flag: inFlag,
    method: "UPI",
    logo: upiLogo,
    amount: "₹ 1,760",
    receiverUsername: "priya",
    longitude: 72.88,
    latitude: 19.08,
  },
  {
    flag: phFlag,
    method: "GCash",
    logo: gcashLogo,
    amount: "₱ 1,160",
    receiverUsername: "rico",
    longitude: 120.98,
    latitude: 14.6,
  },
];

export const cashOutAt = (turn: number) =>
  cashOuts[turn % cashOuts.length] ?? cashOuts[0];
