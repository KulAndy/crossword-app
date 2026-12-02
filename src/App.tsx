import { type CrosswordResult, generateCrossword } from "crossword-generator";
import Rand, { PRNG } from "rand-seed";
import React, { useCallback, useEffect, useRef, useState } from "react";

import type { CWGResult } from "./types/CWGResult";
import type { PositionObject } from "./types/PositionObject";
import type { Row } from "./types/Row";

import { CluesList } from "./components/CluesList";
import "./App.css";
import { CrosswordGrid } from "./components/CrosswordGrid";
import { WordsTable } from "./components/WordsTable";
import { generateNumberedLabels } from "./utilities";

const baseUrl = import.meta.env.BASE_URL;
const maxGridSize = 15;

interface Category {
  category: string;
  subcategories: string[];
}

const transformCrosswordResult = (crossword: CrosswordResult): CWGResult => {
  const { grid, placedWords } = crossword;

  const positionObjectArray: PositionObject[] = placedWords.map((word) => ({
    isHorizon: word.direction === "horizontal",
    wordStr: word.word,
    xNum: word.startCol,
    yNum: word.startRow,
  }));

  const height = grid.length;
  const width = height > 0 ? grid[0].length : 0;

  const ownerMap = grid.map((row, rowIndex) =>
    row.map((cell, columnIndex) => {
      if (cell === null) {
        return;
      }

      const isHorizontal = placedWords.some(
        (item) =>
          item.direction === "horizontal" &&
          item.startRow === rowIndex &&
          item.endRow === rowIndex &&
          item.startCol >= columnIndex &&
          item.endCol <= columnIndex,
      );
      const isVertical = placedWords.some(
        (item) =>
          item.direction === "vertical" &&
          item.startRow === rowIndex &&
          item.endRow === rowIndex &&
          item.startCol >= columnIndex &&
          item.endCol <= columnIndex,
      );

      return {
        horizontal: isHorizontal ? 1 : undefined,
        letter: cell,
        vertical: isVertical ? 1 : undefined,
      };
    }),
  );

  return {
    height,
    ownerMap,
    positionObjArr: positionObjectArray,
    width,
  };
};

const headers = new Set([
  "English",
  "Rozdzial",
  "Słówko",
  "Slowo",
  "Word in English",
]);
export default function App() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [selectedSheet, setSelectedSheet] = useState<string>("");
  const [rows, setRows] = useState<Row[]>([]);
  const [cwResult, setCwResult] = useState<CWGResult | null>(null);
  const [userGrid, setUserGrid] = useState<string[][]>([]);
  const [currentWord, setCurrentWord] = useState<null | PositionObject>(null);
  const [lastDirection, setLastDirection] = useState<"across" | "down" | null>(
    null,
  );
  const [wordDirection, setWordDirection] = useState<"across" | "down" | null>(
    null,
  );
  const [isGenerating, setIsGenerating] = useState(false);

  const inputReferences = useRef<HTMLInputElement[][]>([]);
  const numberedLabels = generateNumberedLabels(cwResult);

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${baseUrl}bases.json`, {
      signal: controller.signal,
    })
      .then((resource) => {
        if (!resource.ok) {
          throw new Error("Failed to load /bases.json");
        }

        return resource.json() as Promise<Category[]>;
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setCategories(data);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }

        console.error("Error loading categories:", error);

        if (!controller.signal.aborted) {
          setCategories([]);
        }
      });

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    setSelectedSheet("");
  }, [selectedCategory]);

  useEffect(() => {
    setCurrentWord(null);
    setRows([]);
    setCwResult(null);
    setUserGrid([]);
  }, [selectedSheet]);

  useEffect(() => {
    if (!selectedCategory || !selectedSheet) {
      setRows([]);
      return;
    }

    const csvFileName = `${selectedCategory}/${selectedSheet}.csv`;
    const url = `${baseUrl}csv/${csvFileName}`;

    const controller = new AbortController();

    fetch(url, { signal: controller.signal })
      .then((resource) => {
        if (!resource.ok) {
          throw new Error(`Failed to fetch ${url}`);
        }

        return resource.text();
      })
      .then((csvData) => {
        if (controller.signal.aborted) {
          return;
        }

        const lines = csvData.split("\n");

        const parsed: Row[] = lines
          .map((line) => {
            const columns = line.split(";");

            return {
              def: columns[1] ? columns[1].trim() : "",
              term: columns[0] ? columns[0].trim() : "",
            };
          })
          .filter((row) => !headers.has(row.term.trim()))
          .filter((row) => row.term && row.def);

        setRows(parsed);
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }

        console.error("Error reading CSV:", error);

        if (!controller.signal.aborted) {
          setRows([]);
        }
      });

    return () => {
      controller.abort();
    };
  }, [selectedCategory, selectedSheet]);

  useEffect(() => {
    if (currentWord) {
      setWordDirection(currentWord.isHorizon ? "across" : "down");
      setLastDirection(
        (previous) => previous ?? (currentWord.isHorizon ? "across" : "down"),
      );
    }
  }, [currentWord]);

  const isHorizon = useCallback(
    (w: PositionObject) =>
      (lastDirection === null && w.isHorizon) || lastDirection === "across",
    [lastDirection],
  );

  const handleGenerate = () => {
    if (rows.length === 0 || isGenerating) {
      return;
    }

    setIsGenerating(true);
    setCurrentWord(null);

    try {
      const rand = new Rand(new Date().toISOString(), PRNG.xoshiro128ss);

      const wordList = rows
        .map((r) => r.term.toUpperCase())
        .filter((item) => item.length > 1 && item.length <= maxGridSize);

      // Shuffle instead of using randomness inside the sort comparator.
      for (let index = wordList.length - 1; index > 0; index--) {
        const index_ = Math.floor(rand.next() * (index + 1));
        [wordList[index], wordList[index_]] = [
          wordList[index_],
          wordList[index],
        ];
      }

      if (wordList.length === 0) {
        throw new Error("No suitable words for crossword generation.");
      }

      const MAX_RETRIES = 5;
      let validResult: CrosswordResult | null = null;

      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const result = generateCrossword(wordList, {
          maxAttempts: 20,
          maxGridSize,
          validationLevel: "strict",
          wordCount: Math.min(wordList.length, 12),
        });

        if (result.grid.length > 2 && (result.grid[0]?.length ?? 0) > 2) {
          validResult = result;
          break;
        }
      }

      if (!validResult) {
        throw new Error("Could not generate a valid crossword.");
      }

      const transformedResult = transformCrosswordResult(validResult);

      setCwResult(transformedResult);

      setUserGrid(
        Array.from({ length: transformedResult.height }, () =>
          Array.from({ length: transformedResult.width }, () => ""),
        ),
      );
    } catch (error) {
      console.error("Crossword generation failed:", error);
      setCwResult(null);
      setUserGrid([]);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleFocus = useCallback(
    (y: number, x: number) => {
      if (!cwResult) {
        return;
      }

      const word = cwResult.positionObjArr
        .filter((w) => {
          return w.isHorizon
            ? w.yNum === y && w.xNum <= x && x < w.xNum + w.wordStr.length
            : w.xNum === x && w.yNum <= y && y < w.yNum + w.wordStr.length;
        })
        .toSorted((a, b) => b.wordStr.length - a.wordStr.length)[0];

      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (word) {
        setCurrentWord(word);
      }
    },
    [cwResult],
  );

  const handleInputChange = useCallback(
    (y: number, x: number, value: string) => {
      if (!cwResult) {
        return;
      }
      const newGrid = [...userGrid];
      newGrid[y][x] = value.toUpperCase();
      setUserGrid(newGrid);
      const word = cwResult.positionObjArr.find((w) => {
        return isHorizon(w)
          ? w.yNum === y && w.xNum <= x && x < w.xNum + w.wordStr.length
          : w.xNum === x && w.yNum <= y && y < w.yNum + w.wordStr.length;
      });
      if (word) {
        const currentWordDirection =
          lastDirection ?? (word.isHorizon ? "across" : "down");
        setLastDirection((previous) => previous ?? currentWordDirection);
        const nextX = currentWordDirection === "across" ? x + 1 : x;
        const nextY = currentWordDirection === "across" ? y : y + 1;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (inputReferences.current[nextY]?.[nextX]) {
          setTimeout(() => {
            inputReferences.current[nextY]?.[nextX]?.focus();
            inputReferences.current[nextY]?.[nextX]?.select();
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
            if (inputReferences.current[nextY]?.[nextX]) {
              if (x !== nextX) {
                setLastDirection("across");
              } else if (y === nextY) {
                setLastDirection(null);
              } else {
                setLastDirection("down");
              }
            }
          }, 0);
        }
      }
    },
    [cwResult, userGrid, isHorizon, lastDirection],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent, y: number, x: number) => {
      if (!cwResult) {
        return;
      }
      const word = cwResult.positionObjArr.find((w) => {
        return isHorizon(w)
          ? w.yNum === y && w.xNum <= x && x < w.xNum + w.wordStr.length
          : w.xNum === x && w.yNum <= y && y < w.yNum + w.wordStr.length;
      });
      if (!word) {
        return;
      }
      let newX = x;
      let newY = y;
      switch (event.key) {
        case "ArrowDown": {
          newY = y + 1;
          break;
        }
        case "ArrowLeft": {
          newX = x - 1;
          break;
        }
        case "ArrowRight": {
          newX = x + 1;
          break;
        }
        case "ArrowUp": {
          newY = y - 1;
          break;
        }
        case "Backspace": {
          const newGrid = [...userGrid];
          newGrid[y][x] = "";
          setUserGrid(newGrid);

          const direction =
            lastDirection ??
            wordDirection ??
            (word.isHorizon ? "across" : "down");
          if (direction === "across") {
            newX--;
          } else {
            newY--;
          }

          break;
        }
        default: {
          return;
        }
      }

      setTimeout(() => {
        inputReferences.current[newY]?.[newX]?.focus();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (inputReferences.current[newY]?.[newX]) {
          if (x !== newX) {
            setLastDirection("across");
          } else if (y === newY) {
            setLastDirection(null);
          } else {
            setLastDirection("down");
          }
        }
      }, 0);
    },
    [cwResult, isHorizon, lastDirection, userGrid, wordDirection],
  );

  const wordToDefinition = Object.fromEntries(
    rows.map((r) => [r.term.toUpperCase(), r.def]),
  );

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: 20 }}>
      <h1>Bases / Sheets → Terms / Crossword</h1>
      <div style={{ display: "flex", gap: 12, marginBottom: 18 }}>
        <select
          onChange={(event) => {
            setSelectedCategory(event.target.value);
            setSelectedSheet("");
          }}
          value={selectedCategory}
        >
          <option value="">Select category</option>
          {categories.map((category) => (
            <option key={category.category} value={category.category}>
              {category.category}
            </option>
          ))}
        </select>
        <select
          disabled={!selectedCategory}
          onChange={(event) => {
            setSelectedSheet(event.target.value);
          }}
          value={selectedSheet}
        >
          <option value="">Select sheet</option>
          {selectedCategory &&
            categories
              .find((c) => c.category === selectedCategory)
              ?.subcategories.map((sheet) => (
                <option key={sheet} value={sheet}>
                  {sheet}
                </option>
              ))}
        </select>
      </div>
      {rows.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          <button
            disabled={isGenerating}
            onClick={handleGenerate}
            style={{ marginLeft: 10 }}
            type="button"
          >
            {isGenerating ? "Generating..." : "Generate Crossword"}
          </button>
        </div>
      )}
      {cwResult && (
        <>
          <h2>Crossword Grid</h2>
          <CrosswordGrid
            currentWord={currentWord}
            cwResult={cwResult}
            inputReferences={inputReferences}
            numberedLabels={numberedLabels}
            onFocus={handleFocus}
            onInputChange={handleInputChange}
            onKeyDown={handleKeyDown}
            setLastDirection={setLastDirection}
            userGrid={userGrid}
            wordDirection={wordDirection}
            wordToDefinition={wordToDefinition}
          />
          <h2>Clues</h2>
          <CluesList
            cwResult={cwResult}
            numberedLabels={numberedLabels}
            wordToDefinition={wordToDefinition}
          />
        </>
      )}
      {rows.length > 0 ? (
        <WordsTable rows={rows} />
      ) : (
        selectedCategory &&
        selectedSheet && (
          <p>No rows found (expect col A = term, col B = def).</p>
        )
      )}
    </div>
  );
}
