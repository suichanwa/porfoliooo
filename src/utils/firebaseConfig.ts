import {
  getFirestore,
  collection,
  getDocs,
  addDoc,
  serverTimestamp,
  query,
  orderBy,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getStorage, ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { app } from "./firebaseApp";

const db = getFirestore(app);
const auth = getAuth(app);
const storage = getStorage(app);

// Letters collection reference
const lettersRef = collection(db, "letters");

// Interface for letters
export interface Letter {
  id?: string;
  name: string;
  message: string;
  date: any;
}

// Add a letter
export async function addLetter(letter: Omit<Letter, "id" | "date">) {
  try {
    const docRef = await addDoc(lettersRef, {
      ...letter,
      date: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    console.error("Error adding letter:", error);
    throw error;
  }
}

// Get all letters
export async function getLetters() {
  try {
    const q = query(lettersRef, orderBy("date", "desc"));
    const snapshot = await getDocs(q);
    const letters = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as Letter[];
    return letters;
  } catch (error) {
    console.error("Error getting letters:", error);
    throw error;
  }
}

// Books collection reference
const booksRef = collection(db, "books");

// Interface for books
export interface Book {
  id?: string;
  title: string;
  author: string;
  coverImage: string;
  pdfUrl: string;
  description: string;
  genre: string;
  year: number;
  pages: number;
  myThoughts: string;
  rating: number;
  dateRead: string;
  tags: string[];
  createdAt?: any;
  updatedAt?: any;
}

// Add a book
export async function addBook(
  book: Omit<Book, "id" | "createdAt" | "updatedAt">,
) {
  try {
    const docRef = await addDoc(booksRef, {
      ...book,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    console.error("Error adding book:", error);
    throw error;
  }
}

// Get all books - SIMPLIFIED VERSION for quick fix
export async function getBooks() {
  try {
    // Use simple query without multiple orderBy (no index needed)
    const q = query(booksRef, orderBy("createdAt", "desc"));

    const snapshot = await getDocs(q);
    const books = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    })) as Book[];

    // Sort in JavaScript instead of Firestore
    books.sort((a, b) => {
      if (a.rating !== b.rating) {
        return b.rating - a.rating; // Sort by rating desc
      }
      return new Date(b.dateRead).getTime() - new Date(a.dateRead).getTime(); // Then by date desc
    });

    return books;
  } catch (error) {
    console.error("Error getting books:", error);
    throw error;
  }
}

// Upload file to Firebase Storage
export async function uploadFile(file: File, path: string) {
  try {
    const storageRef = ref(storage, path);
    const snapshot = await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(snapshot.ref);
    return downloadURL;
  } catch (error) {
    console.error("Error uploading file:", error);
    throw error;
  }
}

// Reading progress collection reference
const readingProgressRef = collection(db, "readingProgress");

// Interface for reading progress
export interface ReadingProgress {
  id?: string;
  bookId: string;
  currentPage: number;
  totalPages: number;
  lastReadAt: any;
  userId?: string; // For future user authentication
}

// Save reading progress
export async function saveReadingProgress(
  progress: Omit<ReadingProgress, "id" | "lastReadAt">,
) {
  try {
    const docRef = await addDoc(readingProgressRef, {
      ...progress,
      lastReadAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    console.error("Error saving reading progress:", error);
    throw error;
  }
}

// Get reading progress for a book
export async function getReadingProgress(bookId: string) {
  try {
    const q = query(readingProgressRef, orderBy("lastReadAt", "desc"));
    const snapshot = await getDocs(q);
    const progress = snapshot.docs.find((doc) => doc.data().bookId === bookId);

    if (progress) {
      return {
        id: progress.id,
        ...progress.data(),
      } as ReadingProgress;
    }
    return null;
  } catch (error) {
    console.error("Error getting reading progress:", error);
    return null;
  }
}

export { db, auth, storage };
