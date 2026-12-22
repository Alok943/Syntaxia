import type { NextFunction, Request, Response } from "express";
import { ApiError } from "../errors.js";
import type { AuthenticatedUser, DataGateway, UserRole } from "../types.js";

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

export function requireAuth(gateway: DataGateway) {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || "";
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const token = match[1].trim();
    if (!token) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    req.user = await gateway.verifyToken(token);
    next();
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (!allowedRoles.includes(req.user.role)) {
      throw new ApiError(403, "FORBIDDEN", "You do not have permission to perform this action.");
    }
    next();
  };
}
