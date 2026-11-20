"use client";

import {
  httpsCallable as firebaseHttpsCallable,
  type Functions,
  type HttpsCallable,
  type HttpsCallableOptions,
} from "firebase/functions";

import { trackLoading } from "@/lib/loading";

/**
 * Drop-in `httpsCallable` that shows the full-screen loader while the call runs, with a
 * label saying what's happening. Use it for anything the person is waiting on; call
 * firebase/functions directly only for background work (e.g. AccountHealer).
 */

const LABELS: Record<string, string> = {
  bookClassSession: "Reservando tu lugar",
  cancelBookingSession: "Cancelando la reserva",
  cancelSchedule: "Cancelando la clase",
  setSpotReservation: "Actualizando la cama",
  registerStudent: "Preparando tu cuenta",
  onboardTenant: "Creando tu estudio",
  confirmPurchase: "Confirmando el pago",
  sellPackage: "Agregando créditos",
  createStudentProfile: "Guardando alumno",
  previewStudentDeletion: "Revisando qué se va a eliminar",
  deleteStudent: "Eliminando alumno",
  linkStudentProfile: "Vinculando la cuenta",
  recordPaperWaiver: "Registrando la responsiva",
  generateDemoData: "Generando datos de prueba",
  resetTenantData: "Reiniciando el estudio",
  saveEmailSettings: "Guardando",
  sendTestEmail: "Enviando correo de prueba",
  disconnectEmail: "Desconectando",
  markClubDelivered: "Guardando",
  enterTenant: "Cambiando de estudio",
  getPlatformOverview: "Calculando estadísticas",
  getTenantDetail: "Cargando el estudio",
  setTenantStatus: "Guardando estado",
  submitSubscriptionPayment: "Enviando tu comprobante",
  startCardSubscription: "Abriendo Mercado Pago",
  deleteTenant: "Eliminando el estudio",
  deleteDemoRequest: "Eliminando la solicitud",
  deletePlatformPayment: "Eliminando el pago",
  cancelCardSubscription: "Cancelando el cobro con tarjeta",
  reviewSubscriptionPayment: "Guardando la revisión",
  recordSubscriptionPayment: "Registrando el pago",
  saveTenantBilling: "Guardando el plan",
  updatePaymentMethod: "Guardando forma de pago",
};

export function httpsCallable<RequestData = unknown, ResponseData = unknown>(
  functions: Functions,
  name: string,
  options?: HttpsCallableOptions,
): HttpsCallable<RequestData, ResponseData> {
  const call = firebaseHttpsCallable<RequestData, ResponseData>(functions, name, options);
  return ((data?: RequestData | null) => trackLoading(call(data), LABELS[name] ?? "Cargando")) as HttpsCallable<
    RequestData,
    ResponseData
  >;
}
