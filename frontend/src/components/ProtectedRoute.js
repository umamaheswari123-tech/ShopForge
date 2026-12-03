import React, { useContext } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";

const ProtectedRoute = ({ children, adminOnly = false }) => {
  const { userInfo } = useContext(AuthContext);
  const location = useLocation();

  if (!userInfo) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (adminOnly && userInfo.role !== "admin") return <Navigate to="/" replace />;
  return children;
};

export default ProtectedRoute;
