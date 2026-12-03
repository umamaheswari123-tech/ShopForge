import React from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import MyOrders from "./MyOrders";
import { AuthContext } from "../context/AuthContext";
import { ToastContext } from "../context/ToastContext";
import api from "../api/axiosConfig";

jest.mock("../api/axiosConfig", () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

const base = { items: [{ name: "Mug", quantity: 1, price: 200 }], paymentMethod: "cod", totalAmount: 249, shippingFee: 49, createdAt: "2026-03-01T00:00:00Z", statusHistory: [] };
const renderPage = (orders) => {
  api.get.mockResolvedValue({ data: orders });
  render(
    <MemoryRouter><AuthContext.Provider value={{ userInfo: { name: "Alice", email: "a@x.com" } }}>
      <ToastContext.Provider value={{ showToast: jest.fn() }}><MyOrders /></ToastContext.Provider>
    </AuthContext.Provider></MemoryRouter>
  );
};

test("a delivered order inside the window offers Return, not Cancel", async () => {
  renderPage([{ ...base, _id: "a".repeat(24), status: "delivered", actions: { canReturn: true, canCancel: false, returnDeadline: "2026-03-30T00:00:00Z", defaultReturnRefund: 200 } }]);
  expect(await screen.findByRole("button", { name: "Return order" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cancel order" })).toBeNull();
  expect(screen.getByText(/return this order until 30 Mar 2026/)).toBeInTheDocument();
});

test("a pending order offers Cancel, not Return", async () => {
  renderPage([{ ...base, _id: "b".repeat(24), status: "pending", actions: { canCancel: true, canReturn: false } }]);
  expect(await screen.findByRole("button", { name: "Cancel order" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Return order" })).toBeNull();
});

test("an expired window explains why Return is not offered", async () => {
  renderPage([{ ...base, _id: "c".repeat(24), status: "delivered", actions: { canReturn: false, canCancel: false, returnBlockedReason: "The 7-day return window has ended" } }]);
  expect(await screen.findByText(/return window has ended/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Return order" })).toBeNull();
});

test("shows the return decision, admin note and refund status", async () => {
  renderPage([{
    ...base, _id: "d".repeat(24), status: "returned", actions: {},
    returnRequest: { status: "approved", reason: "damaged", comment: "cracked", adminNote: "Sorry about that" },
    refund: { status: "manual", amount: 200 },
  }]);
  expect(await screen.findByText("Return approved.")).toBeInTheDocument();
  expect(screen.getByText(/Sorry about that/)).toBeInTheDocument();
  expect(screen.getByText(/₹200 refund approved/)).toBeInTheDocument();
  expect(screen.getByText("Returned", { selector: ".status" })).toBeInTheDocument();
});
